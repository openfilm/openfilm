// film render: the deliverable. Frames are rendered in parallel page instances, averaged
// over the shutter for motion blur, encoded with tagged BT.709 color, and muxed with the mix of the film's sounds.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, freemem, tmpdir, totalmem } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { cameraTimeline } from './compound-camera.mjs';
import { clipKind, clipOutsideRanges, FILM_FILE, readFilmFile } from './film-doc.mjs';
import { COLOR_MOVES, movedColor } from './color-motion.mjs';
import { acquireNvencSlot, alphaCompositeFilter, alternateWindowsEncoder, broken, BT709, H264_709, mp4ChipDelivery, encoders, FRAMES_709, hardwareDecoding, hardwareEncoder, holdsQuality, nvencBusy, prores709, unheld } from 'openfilm/kernel/encoders';
import { BrowserMemoryError, memoryError } from 'openfilm/kernel/browser-memory';
import { composeChip, composes } from 'openfilm/kernel/compose';
import { warmWindowsStorage } from 'openfilm/kernel/media-tools';
import { removeFile, replaceFile, tempPath } from 'openfilm/kernel/server/atomic';
import { DRAW_LIST } from './draw-list.mjs';
import { pageRead } from './page-read.mjs';
import { repeatMedia } from './repeat-media.mjs';
import { encodeGraph, encoderWait, FootageDecodeError, RepeatedEncoderStall } from './encoder-wait.mjs';
import { auditedAppleRender } from './apple-decode.mjs';
import { drawingOf, FilmPage, GraphicsStuck, graphicsStuck, launch, loadFailed, measuredPages, observeCanvas, PagePlanningTimeout, SOFTWARE_GL, watchPagePlanning } from './host.mjs';
import { windowsCommitAvailable } from './windows-memory.mjs';
import { exactRate, ffmpegRate } from './rate.mjs';
import { asIsCopies, browserCopies, canPrepareAhead, cameraCaptureFrames, cameraCompositionCopies, RawPlaybackError, gradedCopies, gradeKey, gradeRange, lateMatrixCopy, partialCopy, playedAsIs, preparePreviewMatrix, readyPreviewMatrix, sweepSeek } from 'openfilm/kernel/seekable';
import { prepareInOrder } from './render-ahead.mjs';
import { checkDolbyPicture, defaultAppleMP4, deliveryView } from './dolby-picture.mjs';
import { filmGrades, filmVideoParts, filmVideos, mediaOnlyTimeline, pageCutFrames } from './film-videos.mjs';
import { ffmpeg, filmSound, fmt, hash, kill, locate, mix, open, outDir, parseTarget, rangeArgument, shown, UsageError, write } from './shared.mjs';
import { burned } from './burn.mjs';
import { reviewFrames } from './samples.mjs';
import { failureOf, ranOutOfMemory } from './render-retry.mjs';
import { renderSelection, selectionClips, selectionFrame } from './render-ranges.mjs';
import { isLoudness, LOUDNESS_RANGE, LOUDNESS_SLACK, loudnessText, toLoudness, TRUE_PEAK } from './loudness.mjs';
import { CHUNK_SECONDS, STUDIO_SHUTDOWN, alignRateWindows, checkedParts, chunkStore, chunksOf, plannedFor, settingsOf, signature } from './render-resume.mjs';
import { alike, asShown, captionsAlone, framesIn, layersOf, repeatedPlans, settle, straight, straightPlan, straightRuns, straightStarts } from './direct.mjs';
import { COMPOSE_INPUTS, amfCamera, blocksEveryRun, compose, composeFilm, composeFrames, composeInputs, composeParts, composePlan, composeWindow, continuousFootage, inputBoundedParts, pictureKeys, warmMain10 } from './compose.mjs';
import { HEADLESS_RASTER_VERSION } from 'openfilm/engine';
import { drawnFrames, keepsChange, momentsOf } from './keeps-change.mjs';
import { appBrowser } from './app-browser.mjs';
import { deliveryOutputs, encodeMetal, layerCoverage } from './metal.mjs';
import { handsOver } from './metal-live.mjs';
import { pageFilm, planMetal, sampleMetal } from './metal-timeline.mjs';
import { observePage } from './metal-pages.mjs';
import { prepareWindowsFilters } from './windows-filters.mjs';
import { pageSourceType, captureEvents, eventFilter, svgCapturePage } from './windows-pages.mjs';
import { captureTiles } from './windows-atlas.mjs';
import { encodeSurface, surfaceConfig, SurfaceError } from './surface-encoder.mjs';
import { surfaceCalibration } from './surface-calibration.mjs';
import { gradeDelivery, gradeShot, GradeDeliveryError } from './grade-delivery.mjs';
import { backgroundLimit, fitsBackgroundCuts, surfaceCandidate, surfaceWindow, svgSurfaceCandidate, preferSurface, surfaceDevice } from './surface-video.mjs';
import { checkedSurfaceHash, checkedCompositeHash, checkMp4Delivery } from './surface-check.mjs';
import { patchGraph, planMotion } from './windows-motion.mjs';
import { metalPages } from './metal-pages.mjs';
import { encodeWindows, prepareWindows } from './windows-compositor.mjs';
import { CompositeError, cudaDelivery, encodeCuda } from './cuda-compositor.mjs';
import { main10Eligible, main10Session } from './hdr-compositor.mjs';
import { createWindowsIndex } from './windows-pictures.mjs';
import { fitsPair, nv12Readers, runReadPairs, uhdReaders, watchReadBudget } from './windows-readers.mjs';
import { browserLimit, canOverlapRecording, drawingGate, pageQueues, phoneFeedback, phoneSample, runPhone, sourceBudget, surfaceWorkerLimit, verifiedMain10 } from './windows-schedule.mjs';

/**
 * A render's format that keeps the frames as the browser drew them: its PNGs, one a frame, stored as they come
 * (nothing decoded or encoded while the browsers draw), for a host that finishes them in one pass of its own (an
 * editing project's pages, exports.mjs). One sample a frame, drawn with alpha (or `fine`).
 */
export const AS_DRAWN = Object.freeze({ video: ['-c:v', 'copy'], pix: 'copy', copy: true });

/** Output formats: picture codec, pixel format, sound codec. Transparency needs .webm or .mov. */
const SDR_420 = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p';

const FORMATS = {
  '.mp4': { video: ['-c:v', 'libx264', '-preset', 'medium', '-crf', '16', ...BT709], pix: `${SDR_420},${FRAMES_709}`, audio: ['-c:a', 'aac', '-b:a', '192k'], tag: H264_709 },
  '.webm': { video: ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '20', '-row-mt', '1', ...BT709], pix: `scale=out_color_matrix=bt709:out_range=tv,format=yuva420p,${FRAMES_709}`, audio: ['-c:a', 'libopus', '-b:a', '160k'], tag: [] },
  '.mov': { ...prores709('prores_ks', true), audio: ['-c:a', 'pcm_s16le'], tag: [] },
};

// Some older builds have AAC but lack the fast coder. Only a diagnostic naming
// this option permits another attempt. Both attempts use their own cache key.
const UNSUPPORTED_AAC_CODER = /(?:unrecognized|unknown) option ['"]?-?aac_coder['"]?(?:[.\s]|$)|option ['"]?-?aac_coder['"]? not found\b|error setting option ['"]?aac_coder['"]? to value ['"]?fast['"]?(?:[.\s]|$)/i;

/** @param {(codec: string[]) => Promise<void>} encode @param {AbortSignal} signal */
export async function encodeHighAac(encode, signal) {
  const high = ['-c:a', 'aac', '-b:a', '256k', '-aac_coder', 'fast'];
  for (const codec of [high, FORMATS['.mp4'].audio]) {
    signal.throwIfAborted();
    try {
      await encode(codec);
      return codec === high;
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof Error) || !/^ffmpeg[: ]/.test(error.message)) throw error;
      if (error.name === 'AbortError' || /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOSPC') throw error;
      if (codec === high && UNSUPPORTED_AAC_CODER.test(error.message)
          && !/no space left on device|not enough space on the disk|\bENOSPC\b/i.test(error.message)) continue;
      // Preserve the ffmpeg details across the worker boundary. Retrying the
      // picture on a different encoder cannot fix an audio failure.
      throw Object.assign(new Error(error.message, { cause: error }), { code: 'MOVIE_AUDIO' });
    }
  }
}

/** Bits per pixel per frame for the chip's H.264: Studio's "high", with room for screen text (exports.mjs). */
const CHIP_BPP = 0.165;
const mp4Delivery = (encoder, size, fps, quality) => mp4ChipDelivery(encoder,
  Math.min(120e6, Math.max(2e6, size.w * size.h * fps * CHIP_BPP)), { gop: fps * 2, quality });

/** Match the actual even-sized delivery when starting a driver check before Chromium opens.
 * @param {number} w @param {number} h @param {number} scale */
function outputSize(w, h, scale) {
  const even = (/** @type {number} */ n) => n - (n % 2);
  return { w: even(Math.round(w * scale)), h: even(Math.round(h * scale)) };
}

/**
 * The container's picture through the graphics chip, when it has an encoder that works and takes the picture's size:
 * H.264 for an MP4, held to Studio's "high" quality when the chip holds one (else given its bitrate), a key frame
 * every two seconds; ProRes 4444 for a MOV. Null otherwise: the container's own.
 * @param {string} ext @param {{ w: number, h: number }} size @param {number} fps
 */
async function chipFormat(ext, size, fps) {
  const large = Math.max(size.w, size.h) > 4096;
  if (Math.min(size.w, size.h) < 64 || (large && (process.platform !== 'win32' || ext !== '.mp4' || Math.max(size.w, size.h) > 8192))) return null;
  const have = await encoders();
  if (ext === '.mp4') {
    const qualitySize = process.platform === 'win32' || process.platform === 'linux' ? size : undefined;
    const encoder = await hardwareEncoder(large ? 'hevc' : 'h264', have, process.platform, qualitySize);
    if (!encoder) return null;
    const quality = await holdsQuality(encoder, qualitySize) ? /** @type {const} */ ('high') : undefined;
    return { encoder, format: mp4Delivery(encoder, size, fps, quality) };
  }
  if (ext === '.mov') {
    const encoder = await hardwareEncoder('prores', have);
    return encoder ? { encoder, format: prores709(encoder, true) } : null;
  }
  return null;
}

/**
 * Never let a cancelled mux or failed delivery check truncate the last good movie.
 * Studio already owns a private staging file (and may watch its open descriptor on
 * an external drive). Otherwise write beside the destination for an atomic rename.
 * @param {string} out
 * @param {{single?: string, staged?: boolean, signal?: AbortSignal}} options
 * @param {(file: string) => Promise<void>} mux
 * @param {(file: string) => Promise<void>} verify
 */
export async function saveRender(out, { single, staged, signal }, mux, verify) {
  const beforeRename = () => signal?.throwIfAborted();
  const publish = (/** @type {string} */ file) => replaceFile(file, out, { metadataOnly: true, beforeRename });
  beforeRename();
  if (single) {
    await verify(single);
    try { return await publish(single); }
    catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EXDEV') throw error;
      signal?.throwIfAborted();
    }
  }
  const file = staged ? out : tempPath(join(dirname(out), '.openfilm')) + extname(out);
  try {
    await mux(file);
    signal?.throwIfAborted();
    await verify(file);
    beforeRename();
    if (!staged) await publish(file);
  } catch (error) {
    if (!staged) await removeFile(file, { force: true }).catch(() => {});
    throw error;
  }
}

/** The encoder a format's picture options name. @param {string[] | undefined} video */
const encoderOf = (video = []) => video[video.indexOf('-c:v') + 1] ?? 'ffmpeg';

/** Studio can also request a software Main 10 session with the VideoToolbox encoder name.
 * @param {string[]} video */
export function hardwareVideoToolbox(video) {
  return /^(?:h264|hevc)_videotoolbox$/.test(encoderOf(video))
    && !video.includes('-alpha_quality')
    && !video.some((arg, i) => (arg === '-require_sw' || arg === '-allow_sw') && video[i + 1] !== '0');
}

/**
 * An encode's error, said plainly when the encoder ran out of memory: each browser feeds an encoder of its own, so
 * fewer browsers is what helps. Any other error as it is.
 * @param {unknown} e @param {number} workers @param {string} [encoder]
 */
export function outOfMemory(e, workers, encoder) {
  if (!(e instanceof Error) || !ranOutOfMemory(e.message) || e instanceof FootageDecodeError || nvencBusy(encoder, e)) return e;
  const said = workers > 1
    ? `ffmpeg ran out of memory with ${workers} browsers rendering at once: try fewer, for example --workers ${Math.floor(workers / 2)}`
    : 'ffmpeg ran out of memory: close other apps and try again';
  return Object.assign(new Error(`${said}\n${e.message}`, { cause: e }), { code: 'ENCODER_OOM' });
}

// Only short, single-part draft layers can use an uncompressed intermediate.
// Leave room for simultaneous draws, final encodes and the rest of the export.
function layerFormat(out, size, frames, single) {
  if (single && frames * size.w * size.h * 4 <= 384 * 1024 ** 2) {
    try {
      const { bavail, bsize } = statfsSync(dirname(out));
      if (bavail * bsize >= 8 * 1024 ** 3 && statSync(dirname(out)).dev === statSync(tmpdir()).dev) {
        return { pix: 'setsar=1', video: ['-c:v', 'rawvideo', '-pix_fmt', 'bgra', '-threads', '1'] };
      }
    } catch { /* the compressed path needs no free-space estimate */ }
  }
  return { pix: 'format=rgba,setsar=1', video: ['-c:v', 'png', '-threads', '2', '-compression_level', '1', '-pred', 'sub', '-pix_fmt', 'rgba'] };
}

/** Two complete GOPs or more, ending exactly at a GOP boundary. An
 * unmatched tail or a long film retains the usual bitrate window. */
export function appleBrowserWindow(total, fps, video, seconds) {
  const gop = video.indexOf('-g');
  if (seconds !== 5 || !Number.isInteger(fps) || fps < 20 || fps > 60 ||
      gop < 0 || Number(video[gop + 1]) !== fps * 2) return seconds;
  return total >= fps * 4 && total < seconds * 2 * fps && total % (2 * fps) === 0 ? 2 : seconds;
}

export async function render(args, opts = {}) {
  if (opts.hdr != null && opts.hdr !== 'hlg') throw new UsageError('Expected --hdr hlg');
  // Keep elapsed time and preparation progress continuous across browser retries.
  const started = Date.now();
  let lastPrepared = -1;
  const prepared = (/** @type {number} */ k) => {
    const step = Math.round(k * 100);
    if (step > lastPrepared) { lastPrepared = step; opts.onPrepare?.(step / 100); }
  };
  const pass = (surface, paceVideo = false) => renderPass(args, opts, surface, { started, prepared, paceVideo });
  if (opts.encoderMode === 'apple-only') {
    // Enforce the contract again at the worker boundary, including resumed jobs.
    // No WebCodecs, grade-only encoder, quality swap or second bitrate pass.
    const video = opts.format?.video;
    if (process.platform !== 'darwin' || process.arch !== 'arm64' || !Array.isArray(video)
        || !hardwareVideoToolbox(video) || !video.includes('-allow_sw') || !video.includes('-require_sw')
        || video.filter(arg => arg === '-c:v').length !== 1 || opts.format.ceiling || opts.format.copy
        || opts.keepsChange || opts.hardware === false || opts.alpha || opts.hdr) {
      throw new UsageError('Apple hardware only requires a hardware-only H.264 or HEVC VideoToolbox format.');
    }
    opts = { ...opts, workers: opts.workers ?? 1 };
    return auditedAppleRender(() => pass(false));
  }
  const mode = process.env.OPENFILM_GPU_FRAMES;
  const request = opts.gpuFrames ?? (mode === '0' ? false : mode === '1' ? true : 'auto');
  if (opts.hdr && (!request || opts.cudaComposite === false || process.env.OPENFILM_CUDA_COMPOSITE === '0' ||
      opts.hardware === false || process.platform !== 'win32')) {
    throw new UsageError('HLG requires the native Windows GPU compositor and NVIDIA hardware encoding');
  }
  if (!request) return pass(false);
  // A different AVC configuration can't safely replace just one part. Close
  // every worker before retrying on the original path, with fresh documents.
  try {
    return await pass(request).catch(async error => {
      if (!(error instanceof PacedVideoRequired) || opts.signal?.aborted) throw error;
      // A frozen edit is opened from its resolved directory, even when the
      // original command named film.html or a folder inside the project.
      args = [error.dir];
      opts = { ...opts, timeline: error.timeline };
      const result = await pass(request, true);
      return { ...result, drawing: { ...result.drawing, surfacePacingFallbacks: 1 } };
    });
  }
  catch (error) {
    if (opts.hdr === 'hlg') throw error;
    if (error instanceof CompositeError && !opts.signal?.aborted) {
      console.error('openfilm: ' + error.message + ', retrying the complete picture without CUDA composition');
      const result = await render(args, { ...opts, cudaComposite: false });
      return { ...result, drawing: { ...result.drawing, cudaCompositeFallbacks: 1 } };
    }
    if (error instanceof GradeDeliveryError && !opts.signal?.aborted) {
      console.error('openfilm: direct grade unavailable, retrying the standard grade');
      const result = await pass(false);
      return { ...result, drawing: { ...result.drawing, gradeFallbacks: 1 } };
    }
    if (!(error instanceof SurfaceError) || opts.signal?.aborted) throw error;
    console.error('openfilm: ' + error.message + ', retrying with ordinary browser capture');
    const result = await pass(false);
    return { ...result, drawing: { ...result.drawing, surfaceFallbacks: 1 } };
  }
}

// Chromium's frame pacing is fixed at launch. Retry the same frozen edit
// with normal presentation callbacks before falling back from WebCodecs.
class PacedVideoRequired extends Error {
  constructor({ dir, frozenTimeline }, cause) {
    super('video requires display pacing', { cause });
    this.dir = dir;
    this.timeline = frozenTimeline;
  }
}

/** One go at it, and another in the headless browser when the app's own is lost on the way. */
async function renderPass(args, opts, requestSurface, progress) {
  /* a page's own encoder, asked for by name, is tried in the browser it is known in */
  const app = requestSurface === true ? null : appBrowser(opts);
  try { return await renderPicture(args, opts, requestSurface, app, progress); }
  catch (error) {
    const why = app?.failed;
    if (!why || opts.signal?.aborted || (opts.encoderMode === 'apple-only' && failureOf(error) === 'encoder')) throw error;
    console.error(`openfilm: ${why.message}, drawing the complete picture in the headless browser`);
    await app.close();
    const result = await renderPicture(args, opts, requestSurface, null, progress);
    return { ...result, drawing: { ...result.drawing, appBrowserLost: why.message } };
  } finally { await app?.close(); }
}

/** @param {ReturnType<typeof appBrowser>} app the app's own browser, where there is one */
async function renderPicture(args, opts, requestSurface, app, { started, prepared, paceVideo }) {
  prepared(0);
  const { film: target, at, range } = parseTarget(args);
  if (range && opts.ranges) throw new UsageError('choose a range or ranges, not both');
  if (opts.loudness != null && !isLoudness(opts.loudness)) throw new UsageError(`--loudness is a target from ${LOUDNESS_RANGE[0]} to ${LOUDNESS_RANGE[1]} LUFS, e.g. --loudness=-14 for online video`);
  if (at != null) throw new UsageError(`it takes a range (for example ${at}-${at + 2}), not one time; for one frame use openfilm film look ${at}`);
  /* --subtitles: a project's subtitles from before caption tracks (its voices' transcripts in the style Studio kept),
     the project's film drawn around by a page that burns them in (the export's own, burn.mjs),
     rendered in its place, from the project's folder, named as the film's own render is. Studio burns only the
     project's film, so a page of it is refused */
  if (opts.subtitles) {
    const loc = locate(target);
    const own = existsSync(join(loc.root, FILM_FILE)) ? FILM_FILE : 'index.html';
    if (decodeURI(loc.entry) !== own) throw new UsageError(`--subtitles burns the subtitles into the project's film: render the project's folder, not ${decodeURI(loc.entry)}`);
    const { subtitlesForExport } = await import('../server/captions.mjs');
    /* a film with caption tracks has its subtitles in its picture already: rendered as it is */
    if ((await subtitlesForExport(loc.root)).tracks) return await render(args, { ...opts, subtitles: false });
    const burn = await burned(loc.root, { burnSubtitles: true }, subtitlesForExport, !!opts.alpha);
    if (!burn) throw new UsageError('--subtitles: the film has no subtitles to burn in');
    try {
      return await render([burn.dir, ...(range ? [rangeArgument(range)] : [])], { ...opts, subtitles: false, root: loc.root, nameAs: { dir: loc.dir, name: loc.name } });
    } finally {
      await burn.remove();
    }
  }
  /* `root`: the folder to serve (a host rendering an edit kept elsewhere in a project serves the project). The videos
     the pages ask for are noted, and served as their fast-seeking copies once there are some (seekable.mjs). */
  const videos = new Set();
  /** @type {Map<string, string>} each file the pages asked for, as it was when first asked: what the chunks are drawn
   * from. One asked for and not there (or refused: a link out of the folder) is '' — the page draws otherwise once it is */
  const used = new Map();
  const missed = (/** @type {string} */ file) => { if (!used.has(file)) used.set(file, ''); };
  const onSource = (/** @type {string} */ file, /** @type {string} */ source) => {
    if (!used.has(file)) used.set(file, signature(file));
    if (source !== file && !used.has(source)) used.set(source, signature(source));
    if (warmMP4 && /\.mp4$/i.test(source)) {
      warmMP4 = false;
      void warmMain10(source, opts.signal).catch(() => {});
    }
  };
  /** @type {Map<string, string>} */
  let copies = new Map();
  /** @type {Map<string, string>} the graded copies of the film's videos graded by LUTs, by their keys (seekable.mjs) */
  let graded = new Map();
  /** @type {Map<string, number>} source-clock offsets for copies limited to the selected film ranges */
  const gradeOrigins = new Map();
  /** @type {Map<string, string>} the copies the frames drawn here are given of footage, or of its copy, to show it as
   * it is (seekable.mjs asIsCopies), by what they replace. Made once the footage is looked at: the film's page is given
   * the files themselves until then */
  let asIs = new Map();
  /** @type {((file: string, query: URLSearchParams | undefined, source: string, referer?: string) => Promise<void> | undefined) | undefined} */
  let prepareLate;
  /** @type {Set<string>} the files a page other than the film was given lifted, while the film's clips of them are
   * shown as they are from a copy of their parts: said once each */
  const liftedInPages = new Set();
  /** the film's page, as a request's referer names it (its path in the folder): set once the film is known */
  let filmPath = /** @type {string | null} */ (null);
  // Preparation and serving must agree about who can use a partial copy.
  const fromFilm = (/** @type {string | undefined} */ referer) => {
    if (!referer || filmPath == null) return false;
    try { return decodeURIComponent(new URL(referer).pathname) === filmPath; } catch { return false; }
  };
  const swap = (/** @type {string} */ file, /** @type {URLSearchParams | undefined} */ query, /** @type {string} */ source = file, /** @type {string | undefined} */ referer = undefined) => {
    if (clipKind(file) === 'video') videos.add(file);
    const gradedCopy = graded.get(query?.get('of-grade') ?? '');
    if (gradedCopy) return gradedCopy;
    /* a copy of the parts the film plays of a long video (to seek in it, or to show it as it is) goes to the film
       alone: a page in it that plays the same file may play another part, which the copy does not have (one that does
       not say who asked gets the file) */
    const byFilm = fromFilm(referer);
    const given = (/** @type {string | undefined} */ c) => (c && partialCopy(c) && !byFilm ? undefined : c);
    const copy = given(copies.get(file));
    const asItIs = given(asIs.get(copy ?? file));
    /* such a page given footage lifted that the film's clips show as they are (of a big file, only the parts they play
       are copied for that): said once */
    if (!asItIs && !byFilm && asIs.has(copies.get(file) ?? file) && !liftedInPages.has(file)) {
      liftedInPages.add(file);
      console.error(`openfilm film render: ${shown(file)}: a page in the film plays it with its middle tones lifted, as the browser shows it: only the parts the film's clips play of it are copied to be shown as they are`);
    }
    return asItIs ?? copy ?? null;
  };
  /* a video graded by LUTs plays its graded copy, made before any frame is drawn; its LUTs are what its chunks are
     drawn from too */
  const grade = (/** @type {string} */ file, /** @type {string[]} */ luts, /** @type {number[] | null} */ time = null, /** @type {ReturnType<typeof import('./film-doc.mjs').treatOf> | undefined} */ treat = null) => {
    for (const lut of luts) if (!used.has(lut)) used.set(lut, signature(lut));
    const range = gradeRange(time);
    const key = gradeKey(file, luts, !!opts.fine, range, treat ?? null);
    return key && graded.has(key) ? { key, from: gradeOrigins.get(key) ?? range?.from ?? 0 } : null;
  };
  /* `browsers` (a BrowserPool): the render borrows `workers` of its browsers, draws in a tab of its own in each, and
     gives them back; else it starts its own and closes them */
  const pool = opts.browsers ?? null;
  const lent = pool ? await pool.take(Math.max(1, Math.min(Number(opts.workers ?? 1), opts.startWith ?? Infinity))) : [];
  /* Keep everything the original audio window or any rounded picture sample can use. */
  const rate = exactRate(Number(opts.fps ?? 30));
  const fps = rate.fps;
  const samples = Math.max(1, Number(opts.samples ?? (opts.blur ? 8 : 1)));
  const shutter = Number(opts.shutter ?? 0.5);
  const reach = samples > 1 ? Math.abs(shutter) / (2 * fps) : 0;
  const selectionRanges = range ? [range] : Array.isArray(opts.ranges) ? opts.ranges : [];
  const renderRanges = selectionRanges.every((span) => Array.isArray(span) && span.length === 2 && span.every(Number.isFinite))
    ? selectionRanges.map(([from, to]) => [Math.max(0, Math.min(from, Math.round(from * fps) / fps - reach)),
      Math.max(to, Math.round(to * fps) / fps + Math.max(0, reach - 1 / fps))]) : [];
  let failed = true;
  let probe;
  // Use the same media requirements for planning, calibration and every drawing worker.
  // A silent output still needs the length of an audio clip with no explicit end.
  const pictureOnly = Boolean(opts.silent);
  // Both entry points plan, warm devices and draw from the same edit.
  let windowsGPU = false, effects = false, warmMP4 = false, svgCapture = false, unpacedSurface = false, pageObserver;
  const launchArgs = [];
  const ungraded = [];
  const startGrades = (grades, root, signal) => gradedCopies(grades, root, {
    signal, fine: !!opts.fine, origins: gradeOrigins, commit: windowsCommitAvailable(), failed: ({ file, luts, treat }) => {
      ungraded.push(file);
      const how = [...(luts.length ? [`graded by ${luts.map(shown).join(', ')}`] : []), ...(treat?.steady ? ['steadied'] : []), ...(treat && Object.keys(treat).some((k) => k !== 'steady') ? ['with its picture processed'] : [])].join(' and ');
      console.error(`openfilm film render: ${shown(file)}: its copy ${how} could not be made, so it is drawn as it is`);
    },
  });
  let earlyGrades;
  let movingColor = false, timedGrade = false;
  const onTimeline = (text, snapshot, stage) => {
    // Straight footage and native compositors bypass the film's final, time-dependent filter.
    timedGrade = /openfilm-color-layers/i.test(text) && !!readFilmFile(text).doc?.colorLayers?.length;
    if (!opts.format && !opts.alpha && !opts.fine && COLOR_MOVES.test(text)) {
      const { doc } = readFilmFile(text);
      movingColor = doc?.tracks.some(track => !track.hidden && track.clips.some(clip =>
        !clip.disabled && !clipOutsideRanges(clip, renderRanges) && movedColor(clip, doc.keyframes).length > 0));
    }
    if (process.platform !== 'win32' || pool) return;
    const pages = /<iframe\b/i.test(text);
    const footage = /<video\b/i.test(text);
    const canWarm = opts.compose !== false && opts.straight !== false && !opts.alpha && !opts.fine && !opts.signal?.aborted;
    // A frozen film has already passed validation. Overlap the encoder trial
    // and the decoder's pixel comparison with browser startup. Only their
    // normal, shared caches survive. Recheck the actual size and any later
    // driver failure when choosing the encoder below.
    if (stage && !opts.format && opts.hardware !== false && !opts.alpha && !opts.signal?.aborted &&
        (!opts.out || extname(opts.out).toLowerCase() === '.mp4')) {
      const scale = opts.scale ?? (opts['4k'] ? 3840 / stage.w : 1);
      const size = outputSize(stage.w, stage.h, scale);
      if (Number.isFinite(size.w) && Number.isFinite(size.h)) void chipFormat('.mp4', size, fps).catch(() => {});
    }
    if (snapshot && canWarm && footage && !pages && samples === 1 && !opts.ranges)
      void hardwareDecoding().catch(() => {});
    effects = /(?:clip-path|mask-image|mix-blend-mode|filter)\s*:/i.test(text);
    windowsGPU = canWarm && opts.metal !== false && (effects || (pages && footage && /\.mp4(?:[?#"'])/i.test(text)));
    // Paint CSS on the seek thread.
    if (pages) launchArgs.push('--disable-threaded-animation');
    // Hide scale_cuda compilation behind startup. Hints alone never authorize a transform.
    if (canWarm && (text.match(/<video\b[^>]*\bsrc\s*=\s*["'][^"']*\.mov(?:[?#"'])/ig)?.length ?? 0) >= 2) {
      void hardwareDecoding().then(chip => chip[1] === 'cuda' && !opts.signal?.aborted
        ? prepareWindowsFilters(opts.signal) : null).catch(() => {});
    }
    const lut = /--of-lut\s*:/i.test(text);
    warmMP4 = canWarm && !pages && (text.match(/<video\b[^>]*\bsrc\s*=\s*["'][^"']*\.mp4(?:[?#"'])/ig)?.length ?? 0) >= (lut ? 1 : 2);
    // The validated, frozen entry and exact export ranges are already known.
    // Let the grading cache work during Chromium startup, without exposing
    // partially written copies to the page that measures the original clips.
    if (snapshot && footage && lut && canWarm && !opts.root && !opts.dependencies && !pages && !composes()
        && !(requestSurface && !pool && gradeShot(text))) {
      const grades = filmGrades(snapshot.root, snapshot.entry, { timeline: text, renderRanges });
      if (grades.length) {
        const cancel = new AbortController();
        const signal = opts.signal ? AbortSignal.any([cancel.signal, opts.signal]) : cancel.signal;
        // Start the CUDA chart at the same time as the first grade instead
        // of waiting for Chromium to request the original movie over HTTP.
        if (warmMP4 && /\.mp4$/i.test(grades[0].file)) {
          warmMP4 = false;
          void warmMain10(grades[0].file, signal).catch(() => {});
        }
        const ready = startGrades(grades, snapshot.root, signal);
        ready.catch(() => {});
        earlyGrades = { grades, cancel, ready };
      }
    }
    if (footage && (pages || warmMP4 || lut)) void warmWindowsStorage();
    if (!opts.fine && !opts.keepsChange && !opts.alpha && pageFilm(text)) pageObserver = observePage;
    // The Windows export owns this headless browser. Avoid display pacing
    // between GPU readbacks without changing Studio or a borrowed browser.
    const allowLayers = footage && windowsGPU && requestSurface && !paceVideo && !range && !opts.ranges
      && !opts.partSeconds && opts.hardware !== false && (!opts.format || !!opts.format.ceiling)
      && !opts['4k'] && (opts.scale ?? 1) === 1 && (!opts.out || extname(opts.out).toLowerCase() === '.mp4');
    svgCapture = snapshot && canWarm && samples === 1 && !selectionRanges.length && !opts.keepsChange
      && !opts.holdStill && !opts.draftVideo && !process.env.PLAYWRIGHT_LEGACY_SCREENSHOT
      && (pageObserver === observePage || (pages && footage && !effects && !opts.hdr))
      && svgCapturePage(snapshot, text, footage, allowLayers);
    // A packet reader supplies VideoFrames without a display callback. Only
    // speculate for clocked overlays, then verify the device and every
    // packet window before drawing. Ordinary video still needs display pacing.
    if (svgCapture && allowLayers) {
      const { sharedSeconds, cuts } = svgCapture;
      unpacedSurface = svgSurfaceCandidate(sharedSeconds, fps, requestSurface, opts.workers);
      if (unpacedSurface && cuts.length) {
        const frames = Math.round(sharedSeconds * fps);
        const parts = opts.workers ? chunksOf(0, frames, fps, surfaceWindow(frames, fps, opts.workers)) : [{ a: 0, b: frames }];
        unpacedSurface = fitsBackgroundCuts(cuts, parts, fps, sharedSeconds, opts.workers && stage
          ? backgroundLimit({ width: stage.w, height: stage.h }) : Infinity);
      }
    }
    if ((svgCapture && !footage) || unpacedSurface) launchArgs.push('--disable-frame-rate-limit');
    // With several animated iframes, Chromium can otherwise deliver each
    // canvas paint on a display tick even with the frame limit removed.
    if (unpacedSurface && !svgCapture.single) launchArgs.push('--run-all-compositor-stages-before-draw');
    return { pageObserver };
  };
  const defaultMP4 = defaultAppleMP4(opts, samples);
  const camera = opts.encoderMode === 'apple-only' && !opts.root && !opts.clipView && !opts.dependencies
    && !opts.fine && !opts.review && !opts.ranges && !range && !pool && samples === 1 && opts.metal !== false
    && opts.timeline?.includes('/film.html') && locate(target).entry === FILM_FILE
    ? cameraTimeline(locate(target).root, opts.timeline) : null;
  if (camera) {
    onSource(camera.file, camera.file);
    opts = { ...opts, timeline: camera.timeline };
  }
  // On Apple silicon, a frame of a full-stage 2D canvas page can be taken without waiting for two more paints
  // (observeCanvas). The Windows planning above never runs there.
  if (process.platform === 'darwin' && process.arch === 'arm64' && !pool && !opts.fine && !opts.keepsChange && !opts.alpha
      && samples === 1 && !process.env.PLAYWRIGHT_LEGACY_SCREENSHOT && /<iframe\b/i.test(opts.timeline ?? '')) pageObserver = observeCanvas;
  try {
    probe = await open(target, { review: opts.review, pageObserver, root: opts.root, timeline: opts.timeline, clipView: opts.clipView, renderRanges, pictureOnly, skipMissingAudio: opts.skipMissingAudio, swap, onSource, missed, grade, prepare: (file, query, source, referer) => prepareLate?.(file, query, source, referer), ...(pool ? { browser: lent[0] } : {}),
      // Dependency scans need the original request for the disk-backed edit.
      onTimeline, ...(process.platform === 'win32' && !pool ? { freezeTimeline: !opts.dependencies, launch: { args: launchArgs } } : { freezeTimeline: defaultMP4, ...(app ? { launch: async text => await app.launch(text) ?? launch() } : {}) }) });
  } catch (e) {
    earlyGrades?.cancel.abort();
    await earlyGrades?.ready.catch(() => {});
    await pool?.give(lent, { retire: true });
    throw e;
  }
  const { entry, site, browser, isFilm, root, main } = probe;
  const timeline = probe.frozenTimeline ?? opts.timeline;
  prepared(0.2);
  /* a burned-in render names the project it is for, not the page drawn for it */
  const dir = opts.nameAs?.dir ?? probe.dir;
  const name = opts.nameAs?.name ?? probe.name;
  const meta = probe.film.meta;
  /* drawn without a graphics chip (no driver that reaches it, a virtual machine): every frame is slow, and a host is
     told at once (`onSoftware`), to say so while it waits. A page that cannot say which chip draws it has graphics
     that stopped answering (#705): its browser is closed and the render ends here, drawn again in new browsers,
     another way where there is one (render-worker.mjs), rather than waiting on it for ever */
  // One graphics process draws all the app's windows: this first one says how much of it a window of the film takes.
  const appRoom = app?.room();
  const renderer = await probe.film.gpu().catch(async (/** @type {unknown} */ e) => {
    if (!(e instanceof GraphicsStuck)) return '';
    const drawing = drawingOf(browser);
    await probe.close().catch(() => {});
    await pool?.give(lent, { retire: true });
    e.another = await graphicsStuck(drawing);
    /* the pool's idle browsers were opened as this one was: none is lent again */
    if (e.another) await pool?.closeIdle();
    throw e;
  });
  const software = SOFTWARE_GL.test(renderer);
  if (software) opts.onSoftware?.();
  // The probe already opened untrimmed HTML clips to find their durations.
  // Share only measurements from this frozen edit. Each tab still loads the
  // real document when it draws and checks the file identity before reuse.
  const pageFacts = (process.platform === 'win32' || process.platform === 'darwin')
    && !pool && !opts.clipView && isFilm && entry === main && timeline != null && /<iframe\b/i.test(timeline)
    ? await measuredPages(probe.film).catch(() => null) : undefined;
  /** @type {Map<number, Promise<FilmPage>>} pages of the film that draw its captions alone, by their scale (direct.mjs) */
  const captionPages = new Map();
  const captionPage = (/** @type {number} */ k) => {
    if (!captionPages.has(k)) captionPages.set(k, FilmPage.open(browser, site.url, entry, { scale: k, transparent: true, pageFacts }).then(async (page) => { await captionsAlone(page); return page; }));
    return /** @type {Promise<FilmPage>} */ (captionPages.get(k));
  };
  const closeCaptionPages = async () => {
    const open = [...captionPages.values()];
    captionPages.clear();
    await Promise.allSettled(open.map((page) => page.then((p) => p.close())));
  };
  /* `main`: the film the frozen text is of (shared.mjs open: the project's, or a timeline's of it) */
  const film = isFilm ? entry : opts.root ? main : null;
  filmPath = film ? `/${decodeURI(film)}` : null;
  const source = film === main ? { timeline, renderRanges } : undefined;
  /* the film's videos graded by LUTs (SPEC.md --of-lut) or treated (--of-stabilize, --of-denoise…) get their graded copies, the ones the preview plays (a master
     export's of its own, as its other copies); one that can't be made is drawn as it is, and said. Made before the
     footage is looked at: a graded clip's copy is what is read straight (direct.mjs), and what its frame is drawn
     from when the two are compared */
  const grades = earlyGrades?.grades ?? (film ? filmGrades(root, film, source) : []);
  const prepareGrades = async () => {
    try {
      graded = await (earlyGrades?.ready ?? startGrades(grades, root, opts.signal));
    } catch (e) {
      await probe.close();
      await pool?.give(lent, { retire: true });
      throw e;
    }
  };
  if (earlyGrades) await prepareGrades();
  /** The graded source used by either footage path, including the start of a partial copy.
   * @param {string} file @param {string[]} luts @param {number[] | null} time */
  const gradedSource = (file, luts, time) => {
    const range = gradeRange(time);
    const key = gradeKey(file, luts, !!opts.fine, range);
    const copy = key ? graded.get(key) : null;
    return key && copy ? { file: copy, from: gradeOrigins.get(key) ?? range?.from ?? 0 } : null;
  };

  /* a page without a duration has no end: it is rendered by a range */
  const end = meta.duration ?? Infinity;
  if (!range && !opts.ranges && meta.duration == null) { await probe.close(); await pool?.give(lent); throw new UsageError('this page has no duration, so it has no end: give a range to render, e.g. openfilm film render 0-6'); }
  let selection = null;
  try { if (opts.ranges) selection = renderSelection(opts.ranges, fps, end); }
  catch (e) { await probe.close(); await pool?.give(lent); throw e; }
  const [from, to] = selection ? [0, selection.duration] : range ? [range[0], Math.min(range[1], end)] : [0, end];
  const f0 = Math.round(from * fps);
  const f1 = Math.round(to * fps);
  const total = f1 - f0;
  // A single cut uses the frames we draw for sound and sidecars too. Keep the full film's original duration.
  const frameStart = f0 / fps;
  const duration = range ? total / fps : to - from;
  if (process.platform === 'win32' && !pool && isFilm && total >= 480) void warmWindowsStorage();
  if (total <= 0) { await probe.close(); await pool?.give(lent); throw new UsageError(`nothing to render between ${fmt(from)} and ${fmt(to)}${meta.duration != null ? `: the film is ${fmt(meta.duration)} long` : ''}`); }
  if (range && range[1] > end) console.error(`openfilm film render: ${fmt(range[0])}-${fmt(range[1])} runs past the film's end (${fmt(meta.duration)}): rendered to there`);
  const scale = opts.scale ?? (opts['4k'] ? 3840 / meta.width : 1);
  // A host that has proved static picture intervals (isolated caption cues) may reuse the captured PNG between
  // these source-frame boundaries. Encoding and the output clock still include every frame, including alpha reads.
  if (opts.frameHolds != null && (!opts.alpha || !opts.silent || samples !== 1 || range || opts.ranges
    || !Array.isArray(opts.frameHolds) || !opts.frameHolds.every((f) => Number.isInteger(f) && f >= f0 && f < f1))) {
    await probe.close(); await pool?.give(lent); throw new UsageError('frameHolds requires an isolated, silent transparent render with frame-grid boundaries');
  }
  const frameHolds = timedGrade || opts.frameHolds == null ? null : new Set(opts.frameHolds);
  /* `holdStill`: a frame whose picture its pages' documents say is the one before's is not drawn again (encode) */
  const holdStill = !timedGrade && !!opts.holdStill && !frameHolds && samples === 1;
  const alpha = !!opts.alpha;
  /* the whole film is the person's, beside film.html; a stretch rendered to check something stays in the tool's folder */
  const out = resolve(opts.out ?? (range
    ? join(outDir(dir, 'render'), `${name}-${from}-${to}${alpha ? '.webm' : '.mp4'}`)
    : join(dir, `${name}${alpha ? '.webm' : '.mp4'}`)));
  if (!opts.existingOutputDir) mkdirSync(dirname(out), { recursive: true });
  const container = FORMATS[extname(out).toLowerCase()];
  if (!container) { await probe.close(); await pool?.give(lent); throw new UsageError(`can't write ${extname(out)}: use .mp4, .webm or .mov`); }
  if (alpha && extname(out).toLowerCase() === '.mp4') { await probe.close(); await pool?.give(lent); throw new UsageError('mp4 has no transparency: write .webm or .mov with --alpha'); }
  /* a host may encode the container its own way (Studio's export: another codec, a quality, a frame around the film),
     and gets exactly that; else the picture goes through the graphics chip when it can */
  const own = { ...container, ...opts.format };
  /* frames as the browser drew them (AS_DRAWN): its PNGs, one each, kept as they come */
  if (own.copy && (samples !== 1 || !(alpha || opts.fine) || opts.clear || opts.keepsChange)) {
    await probe.close(); await pool?.give(lent); throw new UsageError('frames as drawn are one PNG a frame: one sample each, with alpha or fine, nothing to swap to');
  }
  /* `clear` (with `alpha`): the format for a page that lets anything through. The page is drawn with `format` while
     every frame is opaque, each frame's alpha read as it is drawn; at the first pixel that shows through it is drawn
     again with `clear`, in the same tabs (an editing project's page: H.264 when it can, PNG with its alpha when not).
     The result says which (`clear`) */
  const clearFormat = alpha && opts.clear ? { ...container, ...opts.clear } : null;
  let clear = false;
  /* the size as it will be written, not as the maths says: the chip is asked about this one, and the summary names it */
  const size = outputSize(meta.width, meta.height, scale);
  const chip = opts.format || opts.hardware === false ? null : await chipFormat(extname(out).toLowerCase(), size, fps);
  let format = chip ? { ...own, ...chip.format } : own;
  let encoder = chip?.encoder ?? encoderOf(own.video);
  let onChip = !!chip;
  /* what each browser takes with its encoders, at this size: one that looks ahead (x264, x265) holds far more than the
     chip's, and a master on the chip may be swapped to one (see keepsChange) */
  // Studio supplies its chosen encoder in opts.format. It still uses the
  // hardware memory budget even though Studio owns any software retry.
  const appleHardware = process.platform === 'darwin' && process.arch === 'arm64' && hardwareVideoToolbox(format.video);
  const hardware = onChip || (process.platform === 'darwin' && hardwareVideoToolbox(format.video))
    || (process.platform === 'win32' && /^(?:h264|hevc)_(?:nvenc|amf|qsv)$/.test(encoder));
  const lookahead = !own.copy && (!hardware || !!opts.keepsChange || /^lib(x26[45]|vpx|aom|svtav1)/.test(encoder));
  /* (`machine`: how it is read, for tests) */
  const budget = () => (opts.machine ?? machine)();
  let each = workerMemory(size, lookahead);
  let decoderPeak = 0;
  if (process.platform === 'win32' && !pool && opts.workers == null) {
    // Use the already resolved times and native dimensions, before the probe tab closes.
    // A cropped 4K layer still needs a 4K decoder, even in a smaller delivery.
    const page = probe.film.page;
    const layers = isFilm ? await watchPagePlanning(page, page.evaluate(() =>
      (window.__filmEditor?.stage.clips() ?? []).filter(c => c.kind === 'video' && !c.hidden && !c.disabled && !c.missing)
        .map(c => ({ at: c.at, end: c.end, w: c.nw, h: c.nh }))), 2000).catch(() => []) : [];
    // Studio supplies its own hardware format. Its software fallback runs a fresh render with a new budget.
    decoderPeak = peakDecoderMemory(layers, renderRanges);
    each = peakWorkerMemory(size, decoderPeak, lookahead);
  }
  /* `startWith`: the most that start a render going on after a failure (render-retry.mjs) */
  const browserCount = (frames) => pool ? lent.length
    : Math.min(opts.startWith ?? Infinity, Number(opts.workers ?? defaultWorkers(budget(), frames, each)));
  /* the film in chunks (render-resume.mjs). A film with footage read straight is cut where that footage begins and
     ends being its whole picture, on whole seconds from its first frame as any chunk is: each stretch of it in chunks
     as long as they come (one ffmpeg reads them, one after another), each stretch drawn in chunks for the browsers
     to share. The cut depends on the film alone, so a render that stopped finds its chunks. `partSeconds` (a host
     encoding at a bitrate): each part drawn that long at least, and no more browsers than parts */
  const second = Math.max(1, Math.round(fps));
  /* a film that is what an editor composes (footage and stills in boxes, pages over them) is composed by ffmpeg where
     it can be, its pages drawn alone only when they change (compose.mjs); reading footage straight (direct.mjs) is
     for a stage that one plain video fills, and is what is left when nothing is composed. Decided before any frame is
     drawn, from the film and a frame of each way it composes a clip drawn both ways */
  const deliveryPixels = FORMATS['.mp4'].pix;
  const nativeRaster = format.pix === deliveryPixels || format.pix === `scale=${size.w}:${size.h}:flags=lanczos,setsar=1,${deliveryPixels}`;
  const directGrade = !timedGrade && requestSurface && !earlyGrades && isFilm && film === main
    && !opts.root && !opts.dependencies && !opts.clipView && !selection && !holdStill && !pool && !opts.partSeconds
    && opts.hardware !== false && opts.metal !== false && opts.compose !== false && opts.straight !== false
    && !opts.fine && !opts.keepsChange && !opts.draftVideo && !opts.verifyDolbyPicture?.burn && !site.usedExternal()
    && !alpha && !frameHolds && samples === 1 && nativeRaster && !format.copy
    && size.w === meta.width * scale && size.h === meta.height * scale && extname(out).toLowerCase() === '.mp4'
    ? await gradeDelivery({ shot: gradeShot(timeline), grades, root, entry, format, encoder, browser, renderer,
      size, fps, first: f0, count: total, signal: opts.signal }).catch(() => null) : null;
  // A compositor that draws looks takes a graded clip's footage through its tables itself. The copy waits until a browser is
  // to draw the clip.
  let gradesWait = grades.length > 0 && !directGrade && !earlyGrades && (appleHardware || (process.platform === 'win32' && composes())) && opts.metal !== false;
  if (grades.length && !directGrade && !earlyGrades && !gradesWait) await prepareGrades();
  if (directGrade) {
    for (const file of directGrade.overlays) used.set(file, signature(file));
    for (const { plan } of directGrade.parts) {
      for (const file of plan.inputs) if (!used.has(file)) used.set(file, signature(file));
    }
  }
  const plain = new Set(film ? filmVideos(root, film, { ungraded: true, ...source }) : []);
  // Adjacent selected clips starting at frame zero have the same picture clock as a regular export.
  // Audio, cache keys and receipts keep the user's selection. A gap, repeat or reorder changes the clock.
  const sourceClock = !selection || (process.platform === 'darwin' && selection.spans.every(span => span.first === span.at));
  const canRead = !timedGrade && !directGrade && opts.straight !== false && isFilm && meta.duration != null && !alpha && sourceClock && samples === 1;
  const canCompose = canRead && opts.compose !== false && !frameHolds;
  const appleQuality = appleHardware && format.video.includes('-q:v');
  // Strict average-rate delivery also uses the validated Metal layer planner.
  // The native movie writer only accepts calibrated quality pairs. Other settings
  // pass unchanged through the Metal BGRA pipe to the probed FFmpeg encoder.
  const appleLayers = opts.encoderMode === 'apple-only' ? appleHardware && !composes() : appleQuality;
  const verifyDolbyPicture = deliveryView(opts.verifyDolbyPicture, { defaultMP4, frozen: probe.frozenTimeline != null && entry === main,
    canCompose, qualityEncoder: onChip && appleQuality });
  if (process.platform === 'darwin' && verifyDolbyPicture && (isFilm || verifyDolbyPicture.burn)) {
    const windows = selection?.spans.map(span => ({ first: span.first, last: span.first + span.count })) ?? [{ first: f0, last: f1 }];
    const cancelCheck = () => { void probe.film.close().catch(() => {}); };
    opts.signal?.addEventListener('abort', cancelCheck, { once: true });
    try {
      opts.signal?.throwIfAborted();
      await checkDolbyPicture(probe.film, root, verifyDolbyPicture.burn ? main : entry, windows, fps, samples, shutter, end, verifyDolbyPicture, opts.signal);
    } catch (error) {
      await probe.close();
      await pool?.give(lent, { retire: true });
      opts.signal?.throwIfAborted();
      throw error;
    } finally { opts.signal?.removeEventListener('abort', cancelCheck); }
  }
  prepared(0.26);
  // A page-only film has no video/still calibration to do. Reuse the metadata
  // tab as the first painter when it is already at delivery size.
  const pagesOnly = canCompose && !grades.length && !plain.size && pageFilm(source?.timeline);
  const reuseProbe = pagesOnly && scale === 1 && !pool && !opts.keepsChange && !videos.size;
  const eventPages = pageObserver === observePage && reuseProbe && !holdStill && !selection && !site.usedExternal() && source?.timeline
    ? await pageSourceType(root, entry, source.timeline, opts.signal) : false;
  // The Windows draft worker isolates one video in its own film. Its unsought metadata tab
  // can paint the same source once we know no playback or color replacement is needed.
  const draftProbe = !timedGrade && process.platform === 'win32' && opts.draftVideo && pool && isFilm && opts.silent
    && alpha && own.copy && scale === 1 && samples === 1 && !grades.length && plain.size === 1;
  let metal = null;
  const windowsIndex = createWindowsIndex();
  let windowsStage, gpuLoad;
  let cudaComposite = false;
  // Isolated footage in a draft has its own clock and no background. Keep
  // pages, grades, remapped time and multi-layer compositions on their existing path.
  const draftLayer = !timedGrade && process.platform === 'darwin' && process.arch === 'arm64' && opts.metal !== false && opts.draftLayer === true && isFilm && own.copy && alpha && opts.silent
    && meta.duration != null && !selection && !frameHolds && samples === 1 && !grades.length
    && plain.size === 1 && scale === 1 && !opts.fine && !opts.partSeconds && extname(out).toLowerCase() === '.mov';
  const nativeEncoder = windowsGPU
    ? !software && plain.size && size.w % 4 === 0 && /^(h264|hevc)_(amf|qsv|nvenc)$/.test(encoder)
    : appleLayers;
  // What a native compositor may be given at all, whichever it is.
  const drawnAlone = opts.metal !== false && canCompose && !verifyDolbyPicture?.burn && !pool && entry === main
    && (!grades.length || gradesWait) && !opts.keepsChange && !opts.fine && !opts.partSeconds && !opts.holdStill
    && extname(out).toLowerCase() === '.mp4' && nativeRaster && source?.timeline != null;
  const itsOwnSize = size.w === meta.width * scale && size.h === meta.height * scale && Math.max(size.w, size.h) <= 4096;
  const metalDelivery = nativeEncoder && drawnAlone && (windowsGPU || verifyDolbyPicture)
    && (pagesOnly || (appleLayers && (grades.length > 0 || /<img\b/i.test(source.timeline))) || (plain.size && (appleLayers || plain.size > 1 || total >= 10 * fps || /<(?:iframe|track)\b|(?:clip-path|mask-image|mix-blend-mode|animation|filter)\s*:/i.test(source.timeline))));
  /** The plan `from` makes of the film, null where it makes none. Its page is read for it: stopped, the browser goes. */
  const planFrom = async (/** @type {() => Promise<any>} */ from) => {
    const cancel = () => void browser.close().catch(() => {});
    opts.signal?.addEventListener('abort', cancel, { once: true });
    try {
      opts.signal?.throwIfAborted();
      const plan = await from();
      opts.signal?.throwIfAborted();
      return plan;
    } catch (error) {
      if (!opts.signal?.aborted && !(error instanceof PagePlanningTimeout)) return null;
      try { await probe.close(); } finally { await pool?.give(lent, { retire: true }); }
      throw error;
    } finally { opts.signal?.removeEventListener('abort', cancel); }
  };
  if ((draftLayer || metalDelivery) && itsOwnSize) metal = await planFrom(async () => {
    // Sample during preparation only. Never wait for a driver utility or
    // override an explicit worker count.
    const sizing = windowsGPU && opts.workers == null && encoder.endsWith('_nvenc') && total >= 4 * FRAMES_PER_WORKER
      ? watchReadBudget(opts.signal ?? new AbortController().signal) : null;
    try {
      const candidate = windowsGPU && requestSurface && opts.cudaComposite !== false
        && process.env.OPENFILM_CUDA_COMPOSITE !== '0' && cudaDelivery(size, rate, format);
      if (windowsGPU && !candidate) windowsStage = prepareWindows(browser, size.w, size.h,
        /(?:clip-path|mask-image|mix-blend-mode)\s*:/i.test(timeline ?? ''));
      const plan = await planMetal({ probe, size, scale, first: f0, last: f1, fps, end, plain, renderer, signal: opts.signal, windowsIndex,
        requireHardwareDecoder: opts.encoderMode === 'apple-only',
        live: !composes() && handsOver(probe.film) }, !!windowsGPU, !!candidate);
      // Keep static pages on the existing compositor. Only opt into the
      // extra GPU work for an effect or a verified CSS title over footage.
      if (!plan || (windowsGPU && !effects && !plan.expected.cssPaths.length)) return null;
      cudaComposite = !!(candidate && plan.cuda709);
      if (windowsGPU && !cudaComposite && !windowsStage) windowsStage = prepareWindows(browser, size.w, size.h);
      // If Dawn cannot create a hardware adapter, keep the normal FFmpeg
      // planner available instead of sending the entire movie to screenshots.
      if (windowsStage) await encoderWait(windowsStage.ready, { signal: opts.signal, timeoutMs: opts.encoderTimeoutMs ?? 20000 });
      return draftLayer && (plan.expected.windows.length !== 1 || plan.expected.windows[0].kind !== 'video'
        || plan.chunks.some(c => c.mode !== 'metal' || c.pages)) ? null : plan;
    } finally {
      gpuLoad = sizing?.read();
      sizing?.close();
    }
  });
  if (!metal) await windowsStage?.close();
  // A short, average-only browser export can split on its existing two-second
  // GOP. Do not repartition constrained delivery or an uneven frame clock.
  if (!metal && opts.encoderMode === 'apple-only' && opts.browserPartSeconds) {
    const short = !app?.draws && !opts.fine && !selection && samples === 1 && !pool
      && /<iframe\b/i.test(source?.timeline ?? '') && format.video.includes('-b:v')
      && !format.video.includes('-maxrate') && !format.video.includes('-bufsize');
    const partSeconds = short ? appleBrowserWindow(total, fps, format.video, opts.browserPartSeconds) : opts.browserPartSeconds;
    opts = { ...opts, partSeconds };
  }
  /** The graphics chip that draws where neither of the two above took the whole film: what it can of it, beside browsers
   * for the rest, as on a Mac. Plain cuts are read straight. @type {Awaited<ReturnType<typeof composeChip>>} */
  let drawingChip = null;
  if (process.platform === 'win32' && !metal && composes() && drawnAlone && itsOwnSize && /^(?:(?:h264|hevc)_(?:amf|qsv|nvenc)|libx26[45])$/.test(encoder)
    && (plain.size || grades.length || /<img\b/i.test(source.timeline)) && /<(?:img|iframe|track)\b|\b(?:style|overrides)\s*=/i.test(source.timeline)) {
    drawingChip = await composeChip();
    if (drawingChip?.version !== DRAW_LIST) drawingChip = null; // a program of another version reads another list
    if (drawingChip) metal = await planFrom(() => planMetal({ probe, size, scale, first: f0, last: f1, fps, end, plain, renderer, signal: opts.signal }));
    if (metal) windowsGPU = false;
  }
  if (gradesWait && !metal) {
    gradesWait = false;
    await prepareGrades();
  }
  for (const lut of metal?.luts ?? []) if (!used.has(lut)) used.set(lut, signature(lut));
  // Prefer native footage and static titles. A predominantly scripted
  // timeline can give every part to the same AVC encoder instead.
  // A completed LUT copy already carries the browser's display transform.
  // Admit only its checked SDR stream, never substitute the camera master.
  const displaySources = new Set([...plain, ...graded.values()]);
  const readyGrades = !grades.length || (graded.size && !ungraded.length
    && grades.every(g => !g.treat && g.luts.length && graded.has(gradeKey(g.file, g.luts, false, g.range))));
  // VideoToolbox's stream through WebCodecs never passes the checks of this route: each Mac export of pages drew its
  // first parts for nothing and began again.
  // Reject a short automatic job before asking Chromium to initialize an
  // encoder it cannot use. An explicit surface request still runs the probe.
  const hopeless = requestSurface === 'auto'
    && (process.platform === 'darwin' || !surfaceCandidate(total, fps, displaySources.size));
  let surface = surfaceConfig({ encoder, format, size, rate, enabled: requestSurface && !hopeless && !app?.draws
    && !metal && !eventPages && canCompose && !selection && !holdStill && !pool && !software
    && readyGrades && !opts.keepsChange && !opts.fine && !opts.clipView && !opts.draftVideo
    && opts.hardware !== false && opts.metal !== false && !opts.partSeconds && !site.usedExternal() && nativeRaster && scale === 1
    && size.w === meta.width && size.h === meta.height && extname(out).toLowerCase() === '.mp4'
    && entry === main && /<iframe\b/i.test(source?.timeline ?? '') && total >= second });
  // Packet-backed SVG jobs can index and prepare their media while Chromium
  // initializes AVC. The choice of device still precedes checkpoint selection.
  // Take a non-blocking load sample during that same probe. Its lifetime is
  // bounded by the probe, including early returns and cancelled preparations.
  const autoWindows = process.platform === 'win32' && !pool && opts.workers == null;
  const surfaceMonitor = surface && autoWindows && total >= 2 * FRAMES_PER_WORKER
    && encoder === 'h264_nvenc' && /NVIDIA/i.test(renderer)
    ? watchReadBudget(opts.signal ?? new AbortController().signal) : null;
  let surfaceLoad;
  const deviceCheck = surface && encoderWait(surfaceDevice(probe.film.page, surface, encoder, renderer),
    { signal: opts.signal, timeoutMs: 2500 }).catch(() => null).finally(() => {
      try { surfaceLoad = surfaceMonitor?.read(); } finally { surfaceMonitor?.close(); }
    });
  let device = unpacedSurface ? null : await deviceCheck;
  if (!unpacedSurface && !device) surface = null;
  if (surface && requestSurface === 'auto') {
    const signal = AbortSignal.any([AbortSignal.timeout(4000), ...(opts.signal ? [opts.signal] : [])]);
    const supported = await encoderWait(preferSurface({ film: probe.film, root, entry,
      a: f0, b: f1, fps, plain: displaySources, index: windowsIndex, signal }), { signal }).catch(() => false);
    if (!supported) surface = null;
  }
  // A backdrop or blend depends on the actual pixels behind the DOM layer.
  const separateBackground = surface && !/(?:mix-blend-mode|backdrop-filter)\s*:|@(?:keyframes|import)|<(?:link|script)\b/i.test(source.timeline);
  if (unpacedSurface && (!separateBackground || !plain.size)) {
    if (metal) await windowsStage?.close();
    await probe.close();
    opts.signal?.throwIfAborted();
    throw new PacedVideoRequired(probe);
  }
  const tryCompose = !surface && !metal && !pagesOnly && canCompose;
  const tryStraight = !surface && !metal && canRead && (plain.size > 0 || grades.length > 0);
  let cameraFile = null;
  if (!directGrade && process.platform === 'darwin' && isFilm && entry === main && f0 === 0 && !range && !selection && !alpha
    && samples === 1 && !frameHolds && end <= 60 && plain.size === 1 && !grades.length
    && /\.(?:mts|m2ts)$/i.test([...plain][0])) {
    // Read the frozen edit while its metadata page is open. An edited, styled or layered picture draws at every clock.
    try {
      const text = source?.timeline ?? readFileSync(join(root, decodeURI(entry)), 'utf8');
      const src = await probe.film.page.evaluate((html) => {
        const d = new DOMParser().parseFromString(html, 'text/html');
        const section = d.body.firstElementChild, clip = section?.firstElementChild;
        if (d.documentElement.attributes.length || d.head.attributes.length || d.body.attributes.length
          || [...d.head.children].some(e => !(e.tagName === 'META'
            && (e.getAttribute('name') === 'viewport' || e.hasAttribute('charset')) || e.tagName === 'STYLE' && !e.textContent?.trim()))
          || d.body.children.length !== 1 || section?.tagName !== 'SECTION' || section.attributes.length
          || section.children.length !== 1 || clip?.tagName !== 'VIDEO' || clip.children.length
          || [...clip.attributes].some(a => !['src', 'id', 'muted'].includes(a.name) && !(a.name === 'at' && a.value === '0'))
          || d.body.textContent?.trim()) return null;
        return clip.getAttribute('src');
      }, text).catch(() => null);
      if (src && !/[?#:%]/.test(src)) {
        const path = resolve(dirname(join(root, decodeURI(entry))), src);
        if (plain.has(path)) cameraFile = path;
      }
    } catch { opts.signal?.throwIfAborted(); }
  }
  // Windows has not sought the metadata page for Dolby checks. The native plan only
  // inspected its layers. Keep this unchanged tab for calibration, even with an overlay.
  // Overlay-only snapshots still use a separate transparent page.
  let calibration = process.platform === 'win32' && tryCompose && scale === 1 && !pool && !grades.length
    && (mediaOnlyTimeline(source?.timeline) || (entry === main && source?.timeline != null && !opts.keepsChange
      && !site.usedExternal() && !probe.film.problems.length && !probe.film.externalRequests.size)) ? probe.film : undefined;
  // Overlap the process's single decoder trial with footage calibration. Both reading paths
  // still await its pixel comparison before using any device.
  if (process.platform === 'win32' && tryStraight && !pool && plain.size && !opts.signal?.aborted) {
    hardwareDecoding().catch(() => {});
  }
  // Keep an untouched, same-size metadata tab for the compositor's full
  // calibration. It is never the overlay tab and never reused across jobs.
  if (opts.encoderMode === 'apple-only' && tryCompose && !pool && !grades.length && !pictureOnly
      && !opts.root && !opts.fine && !selection && !opts.clipView && !opts.dependencies && !opts.review
      && scale === 1 && entry === main && !probe.film.drawnOnce && !site.usedExternal()
      && !probe.film.problems.length && !probe.film.externalRequests.size
      && source?.timeline && /<iframe\b/i.test(source.timeline)) calibration = probe.film;
  const appWindows = await appRoom ?? Infinity;
  if (!unpacedSurface && !metal && (!reuseProbe || (surface && device === 'd3d12'))
      && !draftProbe && !calibration && (tryCompose || !tryStraight)) await probe.film.close();
  let cameraCopies = new Map();
  if (tryCompose && opts.seekable !== false && process.platform === 'darwin') {
    try {
      cameraCopies = await cameraCompositionCopies(plain, root, opts.signal);
      opts.signal?.throwIfAborted();
    } catch (error) {
      if (opts.signal?.aborted || error instanceof RawPlaybackError) {
        try { await probe.close(); } finally { await pool?.give(lent, { retire: true }); }
        throw error;
      }
      // A remux is optional: an unavailable copy leaves the original footage path in use.
    }
  }
  if (cameraCopies.size && calibration) {
    await calibration.close();
    calibration = undefined;
  }
  for (const [file, copy] of cameraCopies) asIs.set(file, copy);
  /** @type {{ from: number, to: number, reason: string }[]} */
  const unsupported = [];
  const filmText = timeline === undefined ? '' : hash(Buffer.from(timeline));
  const resumePlan = plannedFor(outDir(dir, 'render'), opts.resumeAs ?? out, filmText);
  const planned = resumePlan ?? browserCount(f1 - f0);
  // Measure during planning only. Missing or ambiguous GPU telemetry leaves a single native reader.
  let nativeLoad;
  const nativeSizing = tryCompose && process.platform === 'win32' && requestSurface && nativeRaster && encoder.endsWith('_nvenc')
    && opts.cudaComposite !== false && process.env.OPENFILM_CUDA_COMPOSITE !== '0' && Number(opts.workers ?? 2) > 1
    ? watchReadBudget(opts.signal ?? new AbortController().signal) : null;
  const composing = tryCompose
    ? await composeFilm({ browser, site, entry, root, dir, renderer, calibration, nativeHlg: opts.hdr === 'hlg', pageFacts: scale === 1 ? pageFacts : undefined,
      residentNVENC: nativeRaster && /^(h264|hevc)_nvenc$/.test(encoder) && !opts.fine && !opts.keepsChange && !selection && !pool,
      allowCudaScale: !opts.fine && !opts.keepsChange && !pool && nativeRaster && !selection,
      signal: opts.signal, progress: (share) => prepared(0.28 + share * 0.18), timeline: source?.timeline, scale, size, rate, f0, f1, end, second,
      workers: planned, graded: gradedSource, asIs: playedAsIs, cameraCopies, onFallback: opts.onChunkRoute && ((from, to, reason) => { unsupported.push({ from, to, reason }); }) }).catch(async (error) => {
        if (process.platform === 'darwin') error = memoryError(browser) ?? error;
        if (!opts.signal?.aborted && !(error instanceof PagePlanningTimeout) && !(error instanceof BrowserMemoryError)) return null;
        try { await probe.close(); } finally { await pool?.give(lent, { retire: true }); }
        throw error;
      }).finally(() => {
        nativeLoad = nativeSizing?.read();
        nativeSizing?.close();
      })
    : null;
  if (!composing) {
    // Direct calibration and decoding both use the source. Restore its ordinary browser preparation too.
    for (const file of cameraCopies.keys()) asIs.delete(file);
    cameraCopies.clear();
  }
  /** @type {Map<string, import('./direct.mjs').Tone>} colors the direct path restores if a browser copy fails */
  let straightAsIs = new Map();
  /* A successful composition plans every chunk, including those drawn in the browser. Only a film it
     declines needs the direct path's per-source frame, tone and caption comparisons. */
  const readStraight = async () => {
    const page = tryCompose ? await FilmPage.open(browser, site.url, entry, { pageFacts }) : probe.film;
    try {
      const film = await layersOf(page, root, entry, gradedSource, source?.timeline, source?.renderRanges, opts.signal);
      // straightPlan requires footage at the top. A page on its own track
      // covering every sampled frame rules that out before decoder calibration.
      const top = film?.layers[0];
      if (process.platform === 'win32' && top?.kind === 'page' && top.at <= f0 / fps
        && top.end > Math.min((f1 - 1) / fps, end - 1e-4) && film.layers[1]?.track !== top.track
        && film.layers.every(l => l.at < f1 / fps && l.end > f0 / fps)) return null;
      // A full-stage cut above the edit can hide it. Only skip calibration if no plain video can do so.
      if (film && process.platform === 'darwin' && !(opts.partSeconds > 1) && !film.captions.tracks.length) {
        const edit = film.layers.find(l => !l.footage && blocksEveryRun(l, f0, f1, fps, end, second));
        if (edit && !film.layers.some(l => l.footage && l.at < edit.end && edit.at < l.end)) return null;
      }
      if (film?.layers.some((l) => l.footage)) await settle(page, film, rate, meta.duration,
        gradeOrigins.size ? { first: f0, last: f1 } : undefined);
      if (!film?.layers.some((l) => l.footage)) return null;
      /* its captions, drawn alone and laid over the footage, have to come to the picture the page draws: told on
         the first frame that has both. When they do not, the frames with a cue on are drawn */
      if (film.captions.tracks.length && film.captions.still) {
        let same = false;
        const first = gradeOrigins.size ? f0 : 0;
        const last = gradeOrigins.size ? f1 : Math.round(meta.duration * fps);
        for (const f of straightStarts(film, first, last, fps, meta.duration)) {
          const plan = straightPlan(film, f, f + 1, fps, meta.duration);
          if (!plan?.overlays.length || !plan.files.length) continue;
          const t = Math.min(f / fps, meta.duration - 1e-4);
          const alone = await captionPage(1);
          await alone.seek(t);
          const picture = join(outDir(dir, 'render'), `.captions-check-${process.pid}.png`);
          mkdirSync(dirname(picture), { recursive: true });
          writeFileSync(picture, await alone.capture({ format: 'png' }));
          await page.seek(t);
          same = await alike(plan, await page.capture({ format: 'png' }), { stage: film.stage, rate, ground: film.ground, pictures: new Map([[plan.overlays[0].key, picture]]) });
          rmSync(picture, { force: true });
          break;
        }
        film.captions.still = same;
      }
      /* footage the frames drawn here show as it is (seekable.mjs asIsCopies): checked as the page plays the file
         (above), read straight as it is */
      straightAsIs = await asShown(film, playedAsIs);
      return film;
    } finally {
      await closeCaptionPages();
      await page.close();
    }
  };
  prepared(0.47);
  const footage = !composing && !opts.hdr && tryStraight ? await readStraight().catch(() => null) : null;
  prepared(0.5);
  const inChunks = (/** @type {{ a: number, b: number }} */ run) => Array.from({ length: Math.ceil((run.b - run.a) / (CHUNK_SECONDS * second)) }, (_, i) => ({ a: run.a + i * CHUNK_SECONDS * second, b: Math.min(run.b, run.a + (i + 1) * CHUNK_SECONDS * second) }));
  /** @type {Map<{ a: number, b: number }, import('./compose.mjs').Plan>} */
  const composedPlans = new Map();
  /* the film's first composed second a part of its own: it needs the pictures of its first moments alone, and the
     export shows frames coming within seconds of its start, not once ten seconds' pictures are drawn */
  // Starting a second AMF session for a few seconds of the same camera
  // costs more than encoding the tail. FFmpeg still reports live progress.
  const shortAMF = !opts.partSeconds && total > 2 * second && total <= 5 * second && size.w * size.h <= 1920 * 1080 &&
    composing?.runs.length === 1 && composing.runs[0].composed && composing.film.layers.length === 1 &&
    amfCamera(composing.film.layers[0], encoder);
  const composedIn = (/** @type {{ a: number, b: number }} */ run) => (!shortAMF && run.a === f0 && run.b - run.a > 2 * second
    ? [{ a: run.a, b: run.a + second }, ...inChunks({ a: run.a + second, b: run.b })] : inChunks(run));
  /** @type {Map<{ a: number, b: number }, import('./direct.mjs').Plan>} the chunks read straight from footage */
  const plans = new Map();
  /** @type {{ a: number, b: number }[]} */
  let chunks = [];
  const straightInputs = (/** @type {ReturnType<typeof straightPlan>} */ p) => p ? p.segments.length + p.overlays.length : 0;
  const continuous = process.platform === 'win32' ? { rate, scale } : undefined;
  const hlg = opts.hdr === 'hlg';
  const main10 = composing && requestSurface && opts.cudaComposite !== false && process.env.OPENFILM_CUDA_COMPOSITE !== '0'
    && !selection && !pool && !opts.keepsChange && !opts.partSeconds && !grades.length && !opts.fine && !opts.holdStill
    && !cameraCopies.size && !alpha && !software && nativeRaster && extname(out).toLowerCase() === '.mp4'
    && cudaDelivery(size,rate,format,undefined,hlg) && composing.runs.every(r=>r.composed) && main10Eligible(composing.film,hlg)
    ? main10Session(hlg) : null;
  if (main10) {
    // Compressed packets and resident textures do not consume FFmpeg's
    // per-input graph budget. Keep title state and reference frames together.
    for (const c of inChunks({a:f0,b:f1})) {
      const plan = composePlan(composing.film,composing.states,f0,c.a,c.b,fps,end);
      chunks.push(c);
      composedPlans.set(c,plan);
    }
  } else if (directGrade) {
    chunks = directGrade.parts.map(({ a, b }) => ({ a, b }));
  } else if (metal) {
    chunks = metal.chunks;
  } else if (opts.partSeconds > 1) {
    // Fully composable H.264 delivery on macOS can feed one rate-control window from several bounded graphs.
    // A mixed browser span, or a format without that path, keeps the original full-window browser encoder.
    // Studio's requested delivery raster may differ from the even working raster (1366×768 delivered at 1080p).
    // Only its plain native scaling filter is eligible. Apply that filter, including its frame tags, to the encoder.
    const delivery = opts.nativeTargetSize ?? size;
    const nativeScale = `scale=${delivery.w}:${delivery.h}:flags=lanczos,`;
    const pixels709 = FORMATS['.mp4'].pix;
    const streamTarget = process.platform === 'darwin' && encoder === 'libx264' && format.video.includes('-maxrate')
      && (format.pix === SDR_420 || format.pix === pixels709 || format.pix === nativeScale + pixels709 || format.pix === nativeScale + 'setsar=1,' + pixels709);
    chunks = chunksOf(f0, f1, fps, opts.partSeconds);
    if (streamTarget && composing) alignRateWindows(chunks, composing.runs, fps, opts.partSeconds);
    for (const c of chunks) {
      if (composing?.runs.some((r) => r.composed && r.a <= c.a && r.b >= c.b)) {
        const raw = composePlan(composing.film, composing.states, f0, c.a, c.b, fps, end);
        const plan = continuous ? continuousFootage(raw, rate, scale) : raw;
        if (composeInputs(plan) <= COMPOSE_INPUTS || streamTarget) composedPlans.set(c, plan);
      } else if (footage) {
        const plan = straightPlan(footage, c.a, c.b, fps, end);
        if (plan && straightInputs(plan) <= COMPOSE_INPUTS) plans.set(c, plan);
      }
    }
  } else if (composing) {
    for (const run of composing.runs) {
      if (!run.composed) { chunks.push(...chunksOf(run.a, run.b, fps, opts.partSeconds)); continue; }
      for (const { a, b } of composedIn(run)) {
        for (const part of composeParts(composing.film, composing.states, f0, a, b, fps, end, continuous)) {
          chunks.push(part);
          composedPlans.set(part, part.plan);
        }
      }
    }
  } else if (footage) {
    // The straight path also opens a decoder for each cut. Preserve the opportunity to read a short browser chunk.
    const planFor = (/** @type {number} */ a, /** @type {number} */ b) => straightPlan(footage, a, b, fps, end);
    for (const run of straightRuns(footage, f0, f1, fps, end, { grid: second, least: second })) {
      const spans = run.straight ? inChunks(run) : chunksOf(run.a, run.b, fps, opts.partSeconds);
      for (const { a, b } of spans) {
        for (const part of inputBoundedParts(a, b, planFor, straightInputs)) {
          chunks.push(part);
          if (part.plan) plans.set(part, part.plan);
        }
      }
    }
  } else {
    // Amortize verification across a worker's part without giving one worker the whole film.
    const window = surface ? surfaceWindow(total, fps, planned) : opts.partSeconds;
    chunks = chunksOf(f0, f1, fps, window);
    // A resumed job or automatic worker count can split a video differently
    // from the launch hint. Check the final partition before the first draw.
    if (unpacedSurface && !fitsBackgroundCuts(svgCapture.cuts, chunks, fps, end, backgroundLimit(surface))) {
      await probe.close();
      opts.signal?.throwIfAborted();
      throw new PacedVideoRequired(probe);
    }
  }
  /* the browsers draw the rest: as many as those frames are worth. (Named apart from keeps-change's drawnFrames, which
     the check below calls: a count of this name hid it, and every master drawn by the tabs went to the processor's
     encoder, its check failing at once) */
  const browserChunks = directGrade ? [] : metal ? chunks : chunks.filter(c => !plans.has(c) && !composedPlans.has(c));
  const framesToDraw = metal ? metal.chunks.reduce((n,c) => n + (c.mode === 'metal' ? 0 : c.b - c.a), 1)
    : Math.max(1, browserChunks.reduce((n, c) => n + (c.b - c.a), 0));
  const slots = process.platform === 'win32' ? browserChunks.length : chunks.length;
  // Holding a transparent title still leaves a WebCodecs decode, GPU pass
  // and NV12 transfer for every underlying frame. Budget two such frames
  // per browser draw, while counting the moving intervals at full cost.
  const overlayGPU = windowsGPU && metal?.expected.cssPaths.length;
  // The display can be HD while Chromium still has to seek entire UHD
  // sources. Share short fallback runs across two browsers on fast storage.
  const heavyDraw = !metal && hardware && slots > 1 && decoderPeak >= decoderMemory({ w: 3840, h: 2160 })
    && framesToDraw >= FRAMES_PER_WORKER / 2 && framesToDraw < 2 * FRAMES_PER_WORKER
    && !opts.fine && !selection && !alpha && !opts.keepsChange && sourceBudget(plain).fast;
  // Do not inflate the number of frames to force parallel tabs on short jobs.
  const workFrames = overlayGPU ? Math.max(framesToDraw, Math.floor(total / 2))
    : heavyDraw ? 2 * FRAMES_PER_WORKER : framesToDraw;
  const workerCap = Math.min(metal || app?.draws ? (size.w * size.h > 3e6 ? 2 : 4) : Infinity, appWindows);
  let workers = Math.max(1, Math.min(workerCap, browserCount(workFrames), workFrames, slots));
  if (overlayGPU && opts.workers == null && workers > 1) {
    const storage = sourceBudget(plain);
    workers = storage.limit === 1 ? 1 : Math.min(workers, browserLimit(workers, storage, gpuLoad, each));
  }
  // These limits and their calibration read NVIDIA's own counters. Other chips say nothing of their load: they keep the
  // ordinary schedule, which follows the memory.
  const autoSurface = autoWindows && !!surface && encoder === 'h264_nvenc';
  const autoDraw = autoWindows && !metal && workers > 1
    && isFilm && !alpha && !opts.fine && !opts.keepsChange && !selection && !opts.partSeconds && samples === 1
    && !plans.size && !composedPlans.size && hardware && framesToDraw >= 480;
  /* Auto follows the memory while it draws (encodeAll). `most`: as many browsers as the rest of the computer takes */
  const follows = !pool && !metal && opts.workers == null;
  // A mixed Metal render can spend nearly all its time drawing pages. Keep the same memory response
  // while it does, within the compositor's lower limit. All-native jobs retain their own schedule.
  const adaptiveMetal = !pool && !windowsGPU && opts.workers == null && metal?.chunks.some(c => c.mode === 'browser');
  let most = follows || adaptiveMetal ? Math.min(workerCap, defaultWorkers({ ...budget(), available: Infinity }, framesToDraw), slots) : workers;
  /** @type {string[]} videos whose copy could not be made: drawn as they are, said as it happens and in the result */
  const uncopied = [];
  /* the videos get copies this browser plays: those it does not decode here (ProRes; HEVC without a chip for it), and
     for a render of more than a moment those that seek slowly (seekable.mjs). A film's video clips load only when
     their time comes, so they are read from film.html (a page drawn around the project's film, as a burned-in
     subtitle export is, reads the project's); a page's own videos are the ones it asked for */
  /* a video only ever graded plays its graded copy: it needs no other; a file whose every frame in this render is
     read straight needs no copy: no browser plays it */
  const read = composing?.film.layers ?? footage?.layers ?? [];
  const drawnFiles = new Set(read.filter((l) => l.file && chunks.some((c) => !plans.has(c) && !composedPlans.has(c) && l.at < c.b / fps && l.end > c.a / fps)).map((l) => l.file));
  const straightOnly = new Set(read.filter((l) => l.file && !drawnFiles.has(l.file)).map((l) => l.file));
  /* a file played only graded needs no copy as it is, though the page may have opened it before its graded copy was
     made (that copy is made first, above) */
  const gradedOnly = new Set(grades.map((g) => g.file).filter((file) => !plain.has(file) && !ungraded.includes(file)));
  // Nested pages can have video of their own. Only defer top-level sources
  // explicitly covered by the window planner.
  const files = directGrade ? [] : metal ? [...videos].filter(file => !plain.has(file) && !gradedOnly.has(file))
    : [...new Set([...[...videos].filter((file) => !gradedOnly.has(file)), ...plain, ...ungraded])].filter((file) => !straightOnly.has(file) && !cameraCopies.has(file));
  /* what the film plays of each file: a long one gets copies of those parts (seekable.mjs) */
  /** @type {Map<string, number>} */
  const firstUse = new Map();
  const played = film ? filmVideoParts(root, film, { ...source, firstUse }) : undefined;
  /** @type {Map<string, number>} */
  const later = new Map();
  // Only the all-browser route can prepare a file independently: mixed routes resolve the common
  // color treatment of a file before any chunk is drawn. Keep compatibility and master checks eager.
  const windowsAhead = autoDraw && !plans.size && !composedPlans.size && !cameraCopies.size && !pool;
  const pipeline = !metal && opts.seekable !== false && (windowsAhead ||
    (process.platform === 'darwin' && verifyDolbyPicture && !composing && !footage))
    && !cameraFile && !grades.length && !alpha && !opts.keepsChange && !opts.fine
    && samples === 1 && !selection && isFilm && film === main && source?.timeline != null && chunks.length > 1;
  const copyFailed = (/** @type {string} */ file) => {
    uncopied.push(file);
    console.error(`openfilm film render: ${shown(file)}: a copy this browser plays could not be made, so it is drawn as it is`);
  };
  let initial = files;
  // Disk discovery races source preparation. Read its latest snapshot at
  // admission, after any long media conversions rather than before them.
  let drawStorage = autoDraw && opts.seekable === false ? sourceBudget(files) : undefined;
  if (opts.seekable !== false) {
    // Sample in parallel with compulsory preparation. Never delay a short
    // render or ask a pooled/manual worker to change its size.
    const samplingAt = performance.now();
    const sizing = autoDraw && !autoSurface && framesToDraw >= 1200 && slots >= 10 && size.w * size.h <= 2560 * 1440
      && encoder.endsWith('_nvenc') && /NVIDIA/i.test(renderer)
      ? watchReadBudget(opts.signal ?? new AbortController().signal) : null;
    try {
      if (pipeline) {
        for (const file of files) {
          const at = firstUse.get(file);
          // Only partial, late AVC recordings. The Windows painters open
          // fresh tabs after probing, so an earlier metadata read is safe.
          const painters = sizing && workers === 4 ? 5 : workers;
          const useful = windowsAhead
            ? played?.get(file)?.length && at != null && at >= (f0 + second) / fps && canOverlapRecording(chunks, painters, fps, at)
            : !videos.has(file);
          if (at != null && at > f0 / fps && at < f1 / fps && useful && await canPrepareAhead(file, opts.signal)) later.set(file, at);
        }
        initial = files.filter(file => !later.has(file));
      }
      // The automatic surface planner already indexed and verified these
      // AVC tracks. A short selection reads packets sequentially, so don't
      // transcode the entire video just to speed up a handful of checks.
      // Keep cached copies, mandatory conversions and the ordinary retry.
      const sequential = process.platform === 'win32' && separateBackground && requestSurface === 'auto'
        && total <= fps * 30 && initial.every(file => plain.has(file));
      const slow = (!sequential && total >= fps * 2) || (opts.draftSeek && total >= 6 ? /** @type {const} */ ('draft') : false);
      copies = await browserCopies(browser, site.url, root, initial, { signal: opts.signal, requirePlayable: true, normalizeCameraFields: true, slow, fine: !!opts.fine, failed: copyFailed, played,
        commit: windowsCommitAvailable(), onFile: (done) => prepared(0.5 + 0.22 * done / initial.length) });
      // Deferring the only expensive copy can otherwise leave less than
      // one 200 ms CPU sampling interval before choosing the worker count.
      const remaining = 225 - (performance.now() - samplingAt);
      if (sizing && later.size && remaining > 0 && !opts.signal?.aborted) await new Promise(r => setTimeout(r, remaining));
    } catch (e) {
      await probe.close();
      await pool?.give(lent, { retire: true });
      throw e;
    } finally {
      if (autoDraw) drawStorage = sourceBudget(files);
      if (drawStorage) {
        const sample = sizing?.read();
        if (sample) sample.available = Math.min(sample.available, budget().available);
        workers = browserLimit(workers, drawStorage, sample, each);
        most = browserLimit(most, drawStorage, sample && { ...sample, available: Infinity }, each);
      }
      sizing?.close();
    }
  }
  if (follows && process.platform === 'win32' && !drawStorage) most = browserLimit(most, sourceBudget(files), undefined, each);
  if (unpacedSurface) {
    device = await deviceCheck;
    if (!device) {
      await probe.close();
      opts.signal?.throwIfAborted();
      throw new PacedVideoRequired(probe);
    }
    await probe.film.close();
  }
  // Keep planned, the segment boundaries and resume identity unchanged.
  // Limit both the initial painters and any later memory-driven growth.
  let tuning, surfaceStart = 0, surfaceMs = 0, resized = false, recorded = false;
  if (autoSurface) {
    const sample = surfaceLoad && performance.now() - surfaceLoad.at < 3500 ? surfaceLoad : undefined;
    const initial = surfaceWorkerLimit(framesToDraw, fps, slots, sample);
    // A fast device can amortize startup on shorter films. Keep the same
    // hardware, memory and segment limits even when testing a wider group.
    const upper = Math.min(workers, surfaceWorkerLimit(framesToDraw, fps, slots, sample, { pair: 2, third: 12 }));
    const gpu = sample?.gpu;
    const quiet = !!gpu && gpu.encoder < 50 && gpu.decoder < 50 && (gpu.compute ?? 0) < 60 && (gpu.memory ?? 0) < 60;
    if (upper > 1 && quiet && renderer && renderer !== 'none' && !software && !paceVideo
        && !resumePlan && opts.startWith == null && !opts.signal?.aborted && !site.usedExternal()) {
      const text = source.timeline;
      // The film can keep the same URLs while the animation inside an iframe
      // changes. Reuse the probe's content signatures, independent of its folder.
      const pages = [...used].filter(([file]) => /\.(?:html?|css|js|mjs|svg)$/i.test(file))
        .map(([file, signature]) => [basename(file), signature]).sort();
      tuning = await surfaceCalibration({
        adapter: [renderer, gpu?.total, browser.version(), HEADLESS_RASTER_VERSION, encoder, device, process.arch],
        workload: [surface, unpacedSurface, !!separateBackground, decoderPeak, slots,
          text.match(/<iframe\b/gi)?.length, text.match(/<video\b/gi)?.length],
        edit: [text, pages, chunks.map(c => [c.a, c.b])], initial: Math.min(initial, upper), upper, frames: framesToDraw,
      });
    }
    const limit = tuning?.decision.workers ?? initial;
    workers = Math.min(workers, limit);
    most = Math.min(most, limit);
  }
  most = Math.max(workers, most);
  let mostDrawn = workers;
  const drawWith = (/** @type {number} */ browsers) => { mostDrawn = Math.max(mostDrawn, browsers); opts.onWorkerLimit?.(browsers); };
  drawWith(workers);
  /* on a Mac the browser lifts the middle tones of most footage: what it plays of each file is given as a copy it shows
     as it is (seekable.mjs asIsCopies; of a long or big file, of the parts the film plays), as the footage is composed
     and read straight (compose.mjs, asShown). One whose copy can't be made is shown as the browser shows it, wherever
     it is: the film is one picture, however a frame of it is made */
  /** @type {Map<string, string | undefined>} the files whose copy could not be made, and why when it is not ffmpeg's failing */
  const unshown = new Map();
  /** @type {Set<string>} Sources whose earlier Mac checkpoints used the uncompensated transfer. */
  const fullRangeDisplays = new Set();
  const filmOnly = process.platform === 'darwin' && isFilm && (later.size > 0 || [...copies.values()].some(partialCopy))
    && mediaOnlyTimeline(source?.timeline);
  prepared(0.73);
  // A title or animation over a short cut rarely plays the underlying file itself.
  // Keep the full original available for a page seeking outside the cut, but pay
  // for its color remux only on the first request that cannot use the cut.
  /** @type {Set<string> | undefined} */
  const pageOriginals = process.platform === 'darwin' && isFilm && (opts.resumeAs || metal) && !filmOnly ? new Set() : undefined;
  let pageColorFailed = false;
  asIs = await asIsCopies(initial, root, { copies, played, filmOnly, pageOriginals, fullRangeDisplays, signal: opts.signal, failed: (file, why) => unshown.set(file, why) })
    .catch(() => { for (const file of initial) unshown.set(file, undefined); return new Map(); });
  const deferredPageColor = !!pageOriginals?.size;
  prepared(0.8);
  const cameraFrames = cameraFile && !copies.has(cameraFile) && asIs.has(cameraFile)
    ? await cameraCaptureFrames(cameraFile, /** @type {string} */ (asIs.get(cameraFile)), fps, total, opts.signal) : null;
  for (const [file, copy] of cameraCopies) asIs.set(file, copy);
  const startAhead = () => later.size ? prepareInOrder(later, async (batch, signal) => {
    const ready = await browserCopies(browser, site.url, root, batch, { signal, requirePlayable: true, normalizeCameraFields: windowsAhead, slow: total >= fps * 2, failed: copyFailed, played });
    signal.throwIfAborted();
    const colors = await asIsCopies(batch, root, { copies: ready, played, signal, filmOnly, failed: (file) => {
      console.error(`openfilm film render: ${shown(file)}: could not prepare this video's colors`);
    } });
    signal.throwIfAborted();
    for (const [file, copy] of ready) copies.set(file, copy);
    for (const [file, copy] of colors) asIs.set(file, copy);
  }, opts.signal) : null;
  /** @type {ReturnType<typeof startAhead>} */
  let ahead = null;
  const examined = new Set([...files, ...cameraCopies.keys()]);
  if (process.platform === 'darwin') {
    /** @type {Map<string, Promise<void>>} Repeated byte-range requests share one probe and remux. */
    const pending = new Map();
    let queue = Promise.resolve();
    prepareLate = (file, query, source, referer) => {
      const preparing = ahead?.file(file);
      if (preparing) return preparing;
      const original = pageOriginals?.has(file);
      if (original ? fromFilm(referer) || graded.has(query?.get('of-grade') ?? '') || unshown.has(file)
        : examined.has(file) || query?.has('of-grade') || clipKind(file) !== 'video') return;
      const running = pending.get(file);
      if (running) return running;
      const job = queue.then(async () => {
        opts.signal?.throwIfAborted();
        const copy = original
          ? (await asIsCopies([file], root, { signal: opts.signal })).get(file)
          : await lateMatrixCopy(source, root, opts.signal);
        if (copy) asIs.set(file, copy);
        else if (original) pageColorFailed = true;
      }).catch((error) => {
        if (opts.signal?.aborted) throw error;
        if (original) pageColorFailed = true;
        console.error(`openfilm film render: ${shown(file)}: could not prepare this page's video colors`);
      }).finally(() => { pageOriginals?.delete(file); examined.add(file); pending.delete(file); });
      pending.set(file, job);
      queue = job.catch(() => {});
      return job;
    };
  }
  for (const [file, why] of unshown) {
    asIs.delete(file);
    asIs.delete(copies.get(file) ?? file);
    for (const l of composing?.film.layers ?? []) if (l.file === file && l.played) { l.look = l.played; l.played = null; l.shown = null; }
    const told = straightAsIs.get(file);
    if (told && footage) {
      straightAsIs.delete(file);
      for (const l of footage.layers) if (l.file === file && l.footage) l.footage.tone = told;
      for (const c of plans.keys()) plans.set(c, /** @type {import('./direct.mjs').Plan} */ (straightPlan(footage, c.a, c.b, fps, end)));
    }
    console.error(`openfilm film render: ${shown(file)}: a copy the browser shows as it is ${why ? `was not made (${why})` : 'could not be made'}, so its middle tones are drawn lifted, as the browser shows them`);
  }
  uncopied.push(...ungraded);
  // Only drawing browsers need the alternate encoder. Never mix two AVC
  // backends on resume.
  const d3d12 = Boolean(surface && device === 'd3d12');
  if (d3d12) launchArgs.push('--enable-features=D3D12VideoEncodeAccelerator');
  prepared(0.84);

  // A new Chromium GPU process repeats the hardware AVC probe on its first
  // encode. Keep up to four isolated renderers on the GPU we already probed.
  // D3D12 needs different launch flags. Paced retries keep separate browsers.
  const shareSurface = unpacedSurface && !d3d12 && workers > 1 && workers <= 4;
  /* a line of how far it is, to whoever asked for the render */
  const says = opts.say ?? ((/** @type {string} */ line) => { process.stderr.write(`${line}\n`); });
  if (!process.stderr.isTTY && !opts.onProgress) says(`  rendering ${total} frames with ${workers} ${shareSurface ? 'renderers' : workers > 1 ? 'browsers' : 'browser'}…`);
  /* the film in chunks, kept when the render stops: the next render of `out` (or of `resumeAs`, a host writing a
     partial file first) with the same settings, from files as they were, draws only the chunks not there
     (render-resume.mjs). A pool's process draws several renders at once, each into a folder of its own; one drawn beside
     another of the same file leaves its parts to its own next try (`partsOf`, `partsIn`: render-retry.mjs) */
  // An isolated edit has a private staging directory. Keep its temporary
  // pictures beside their destination even when the project is on a NAS.
  const stagedLayer = draftLayer && opts.draftStaging === true;
  const canReuse = () => !site.usedExternal() && !pageColorFailed;
  const store = chunkStore(stagedLayer ? dirname(out) : outDir(dir, 'render'), opts.resumeAs ?? out, extname(out), {
    ephemeral: stagedLayer, canReuse, partsOf: opts.partsOf, partsIn: opts.partsIn,
  });
  const discard = () => { if (opts.signal?.reason !== STUDIO_SHUTDOWN || site.usedExternal()) store.discard(); };
  if (opts.signal?.aborted) discard();
  else opts.signal?.addEventListener('abort', discard, { once: true });
  const work = store.folder;
  // Only the Mac quality-based browser encoder sees the two layers as a single image.
  // Explicit bitrate, motion samples and remapped selections keep their original GOPs.
  const pageCuts = process.platform === 'darwin' && film && !selection && samples === 1 && !alpha
    && encoder === 'h264_videotoolbox' && format.video.includes('-q:v') && !format.video.includes('-force_key_frames')
    ? pageCutFrames(root, film, source?.timeline, fps) : [];
  // Round the browser's JPEG to limited-range 709 accurately for moving grades. Keep native delivery unchanged.
  const browserFormat = (f) => (movingColor || timedGrade) && f.pix === deliveryPixels
    ? { ...f, pix: f.pix.replace('scale=', 'scale=flags=accurate_rnd+full_chroma_int:') } : f;
  const settingsFor = (/** @type {typeof format} */ f) => settingsOf({ entry, root, frames: [f0, f1], fps: ffmpegRate(rate), size, scale, samples, shutter, alpha,
    duration: Number.isFinite(end) ? end : null, fine: !!opts.fine, spans: selection?.spans ?? null, format: browserFormat(f),
    // Older manifests could miss reads from an original or an external source.
    externalCheckpoint: 1, originalReads: 1,
    ...(shortAMF ? { amfSingleWindow: 1 } : {}),
    ...(composing?.film.layers.some(l => l.kind === 'still' && l.motion) ? { fractionalStillMotion: 1 } : {}),
    ...(composing?.film.layers.some(l => l.cudaResident) ? { cudaResident: composing.film.layers.filter(l => l.cudaResident).map(l => l.id) } : {}),
    ...(directGrade ? { gradeDelivery: [2, directGrade.key, directGrade.device, directGrade.quality] } : {}),
    ...(main10 ? { main10: [1,hlg,chunks.map(c=>[c.a,c.b])] } : {}),
    // A later preview may have produced a long copy. Never join its chunks
    // to an earlier short encode, even if both start at the same source time.
    ...(gradeOrigins.size ? { gradeWindows: [...gradeOrigins.keys()].sort().map(k => [k, graded.get(k), gradeOrigins.get(k)]) } : {}),
    // Neither backend can reuse a checkpoint made before we checked the original SPS colour fields.
    ...(surface ? { surface: d3d12 ? 6 : 7, config: surface, intervals: chunks.map(c => [c.a, c.b]) } : {}),
    ...(unpacedSurface ? { unpacedSurface: 1 } : {}),
    ...(process.platform === 'darwin' || process.platform === 'win32' ? { strictFootageDecode: 1 } : {}),
    ...(composing?.film.cudaFit ? { cudaFit: composing.film.cudaFit } : {}),
    ...(composing?.film.fullChroma ? { fullChroma: true } : {}),
    ...(deferredPageColor ? { deferredPageColor: 1 } : {}),
    ...(pageCuts.length ? { pageCuts } : {}),
    ...(app?.draws ? { appBrowser: browser.version() } : {}),
    ...(metal ? { ...(cudaComposite ? { cudaComposite: 1 } : windowsGPU ? { webgpu: 2 } : composes() && !draftLayer ? { compose: 1 }
      : { metal: process.platform === 'darwin' && process.arch === 'arm64' && !draftLayer ? 8 : 3 }),
      intervals: hash(Buffer.from(JSON.stringify(metal.chunks.map(c => [c.a, c.b, c.mode])))) } : {}),
    ...(fullRangeDisplays.size ? { fullRangeDisplays: [...fullRangeDisplays].sort() } : {}),
    ...(filmText ? { timeline: filmText } : {}),
    ...(frameHolds ? { frameHolds: [...frameHolds] } : {}),
    ...(alpha && samples > 1 ? { alphaMix: 1 } : {}) });
  /* chunks a render that stopped drew with alpha, or without the chip after it gave up, are drawn on so */
  if (clearFormat && store.kept === settingsFor(clearFormat)) { clear = true; format = clearFormat; encoder = encoderOf(format.video); }
  else if (chip && store.kept === settingsFor(own)) { onChip = false; format = own; encoder = encoderOf(own.video); }
  let reused = 0;
  let done = 0;
  let drawn = 0;
  /** frames read straight from their footage (direct.mjs) */
  let straightFrames = 0;
  /** frames composed here (compose.mjs) */
  let composedFrames = 0, gradeOverlayFrames = 0;
  const coverageByChunk = new Map();
  let gpuFallbacks = 0, webgpuScaleFrames = 0, browserFrames = 0;
  /** frames the app's browser handed to the encoder as it drew them (encodePages) */
  let pageFrames = 0;
  let videoToolboxJoin = false;
  let phonePeak = 0, phoneThrottled = 0, alternateFailures = 0, alternateProbes = 0;
  let balancedChunks = 0, drawingWaits = 0;
  let d3d11LayerFrames = 0;
  let cudaLayerFrames = 0, cudaTurnFrames = 0, cudaScaleFrames = 0, cudaResidentFrames = 0;
  let cudaReadCandidates = 0, cudaReadPairs = 0;
  // Keep both delivery alternatives until the size of the *whole* movie is
  // known. A detailed shot must not be rate-limited just because its neighbors
  // occupy other chunks. Only files produced in this attempt are trusted.
  // Native parts beside a browser's own (`mixed`) write the first alone: a Mac's one encoder is what every native part
  // waits for, and the few movies past their ceiling are encoded again whole as they are joined, as those of every other
  // route are.
  const rateParts = new Map();
  const mixed = !!metal && !windowsGPU;
  // NVENC already constrains its quality pass with maxrate. A parallel
  // safety encode would consume a second hardware session on every worker.
  const singleNVENC = f => windowsGPU && metal && encoderOf(f.video).endsWith('_nvenc') && f.video.includes('-maxrate');
  const exceeds = ceiling => chunks.reduce((bytes, c) => bytes + statSync(store.file(c)).size, 0) * 8 > ceiling.bits * (total / fps);
  let heldFrames = 0;
  /** what drawing the frames took, every browser's together: seeks, captures, the pages' documents read (holdStill) */
  const clock = { seeks: 0, seekMs: 0, captures: 0, captureMs: 0, keysMs: 0, pageEvents: 0, eventFrames: 0, regionFrames: 0, regionPixels: 0, sheets: 0,
    overlayCaptures: 0, overlayCaptureMs: 0, overlayPrefetches: 0 };
  const surfaceLog = { surfaceFrames: 0, surfaceBytes: 0, surfaceChecks: 0, surfaceVideoFrames: 0, surfaceGradedFrames: 0, surfaceVideoFallbacks: 0 };
  let streamHash;
  const acceptStream = hash => {
    if (!hash || (streamHash && hash !== streamHash)) throw new SurfaceError('AVC configuration changed between parts');
    streamHash = hash;
  };
  opts.onEncoder?.(main10 && hlg ? 'hevc_nvenc' : surface ? 'h264_webcodecs' : encoder);
  /* a terminal gets a live counter; an agent's shell (no TTY) a line every tenth, so a long render never looks hung */
  let t0 = Date.now();
  let told = 0;
  const progress = () => {
    done++;
    drawn++;
    if (drawn === 1) t0 = Date.now(); // the rate from the first frame drawn on: starting the browsers is not a frame's cost
    /* a host showing its own progress (Studio's export) is told each frame, and the terminal is left alone */
    if (opts.onProgress) { opts.onProgress(done, total); return; }
    if (process.stderr.isTTY) { process.stderr.write(`\r  ${done}/${total} frames`); return; }
    const tenth = Math.floor((done / total) * 10);
    if (tenth > told && done < total) {
      told = tenth;
      const left = ((Date.now() - t0) / Math.max(1, drawn - 1)) * (total - done) / 1000;
      says(`  ${done}/${total} frames · about ${Math.ceil(left)} s left`);
    }
  };
  /* frames told done that were not: a part ffmpeg failed at, drawn in the browser after all */
  const unprogress = (/** @type {number} */ n) => {
    done = Math.max(0, done - n);
    drawn = Math.max(0, drawn - n);
    opts.onProgress?.(done, total);
  };
  const problems = [];
  /** @type {Awaited<ReturnType<typeof toLoudness>> | null} */
  let loud = null;
  const audioStop = new AbortController();
  const audioSignal = opts.signal ? AbortSignal.any([audioStop.signal, opts.signal]) : audioStop.signal;
  const sourceClips = opts.silent || !meta.sounds.length ? null
    : filmSound(probe, frameStart, audioSignal, selection?.spans ?? [{ from: 0, to: duration }]);
  // A missing track or cancellation can reject while the cache checks FFmpeg. Keep the
  // original rejection for prepareSound and the numbered-track check below.
  sourceClips?.catch(() => {});
  let audioDir;
  const audioCodec = format.audio;
  let waitingOnAudio = false;
  let audioPhase = null;
  const audioStatus = (phase) => {
    audioPhase = phase;
    opts.onAudioPhase?.(phase);
    if (phase && waitingOnAudio) opts.onPhase?.(phase);
  };
  const repeatScope = (process.platform === 'darwin' || process.platform === 'win32') && opts.repeatScope ? opts.repeatScope + '/strict-decode-1' : opts.repeatScope;
  const repeat = repeatScope ? await repeatMedia(fullRangeDisplays.size ? repeatScope + '/full-range-422' : repeatScope) : null;
  const longPlans = repeat && total >= fps * 60 ? repeatedPlans(plans.values()) : null;
  // The mix runs alongside the picture. Its elapsed time and the final wait for it are different.
  const timing = process.platform === 'darwin' && opts.repeatScope
    ? { soundMs: 0, mixes: 0, mixMs: 0, audioHits: 0, loudnessMs: 0, joinMs: 0 } : null;
  const prepareSound = async (codec) => {
    audioStatus('audio');
    const all = await sourceClips;
    if (!all) return null;
    const clips = selection ? selectionClips(all, selection.spans) : all;
    if (!clips.length) return null;
    /* Independent of picture chunks: an encoder fallback can reset those while the mix is being written. */
    audioDir ??= mkdtempSync(join(dirname(work), `.parts-${process.pid}-audio-`));
    const ext = extname(out);
    const sound = join(audioDir, ext === '.mp4' ? 'sound.m4a' : ext === '.webm' ? 'sound.webm' : 'sound.wav');
    if (opts.loudness != null) {
      const wav = join(audioDir, 'mix.wav');
      const start = performance.now();
      await mix(clips, duration, wav, ['-c:a', 'pcm_f32le'], { signal: audioSignal });
      if (timing) { timing.mixes++; timing.mixMs += Math.round(performance.now() - start); }
      audioStatus('loudness');
      const normalizing = performance.now();
      loud = await toLoudness(wav, sound, codec, { lufs: opts.loudness, signal: audioSignal });
      if (timing) timing.loudnessMs += Math.round(performance.now() - normalizing);
    } else {
      const encode = async (/** @type {string[]} */ selected) => {
        const cache = clips.some(c => c.chain?.length) ? null : await repeat?.entry([process.platform === 'darwin' ? 'audio-sample-clock-1' : 'audio', selected, ext, duration, clips], clips.map(c => c.file));
        if (await cache?.restore(sound)) {
          if (timing) timing.audioHits++;
        } else {
          const start = performance.now();
          try {
            await mix(clips, duration, sound, selected, { limit: true, signal: audioSignal });
          } finally {
            if (timing) { timing.mixes++; timing.mixMs += Math.round(performance.now() - start); }
          }
          audioSignal.throwIfAborted();
          await cache?.save(sound);
        }
        audioSignal.throwIfAborted();
      };
      // Keep the container and picture checkpoint settings intact. A change of
      // video encoder alone must not trigger another mix.
      if (process.platform === 'darwin' && opts.repeatScope && opts.desktopHighAac && ext === '.mp4' && codec === FORMATS['.mp4'].audio) {
        const fast = await encodeHighAac(encode, audioSignal);
        if (timing) Object.assign(timing, fast ? { aacFast256: 1 } : { aacFallback192: 1 });
      } else await encode(codec);
    }
    return sound;
  };
  const mixSound = (codec) => {
    const start = performance.now();
    return prepareSound(codec).finally(() => {
      if (timing) timing.soundMs += Math.round(performance.now() - start);
      audioStatus(null);
    });
  };
  const audio = sourceClips ? mixSound(audioCodec) : Promise.resolve(null);
  audio.catch(() => {});
  /* cancelled (`signal`): stop now, not once every browser has drawn the frame it is on; the finally closes them */
  const cancelled = opts.signal?.aborted ? Promise.reject(new Error('cancelled'))
    : new Promise((_, fail) => opts.signal?.addEventListener('abort', () => fail(new Error('cancelled')), { once: true }));
  // A probe owns a file until its child exits. Interrupt it on either kind
  // of cancellation, but never race the probe itself against these promises.
  const checks = new AbortController();
  cancelled.catch(reason => checks.abort(reason));
  /** @type {import('playwright-core').Browser[]} */
  const browsers = [];
  let acceptingBrowsers = true;
  /** @type {FilmPage[]} the tabs drawing, closed at the end (a pool's browsers stay open) */
  const tabs = [];
  /* what is left of a step given up fails as the browsers close: that is no one's error */
  /* a browser that closes while drawing (a crash, or the system ending it for memory) ends the render at once: its tab may never
     answer again, and nothing it was drawing is waited for */
  const gone = new Error('the browser drawing the page closed (it crashed, or the system ended it)');
  /** @type {(e: Error) => void} */
  let crash = () => {};
  const crashed = new Promise((_, fail) => { crash = fail; });
  crashed.catch(reason => checks.abort(reason));
  /** @type {Map<import('playwright-core').Browser, () => void>} */
  const unwatch = new Map();
  const watch = (/** @type {import('playwright-core').Browser} */ b) => {
    /* ended for the memory the page took: said so */
    const closed = () => crash(memoryError(b) ?? gone);
    b.on('disconnected', closed);
    unwatch.set(b, () => b.off('disconnected', closed));
    if (!b.isConnected()) closed();
  };
  const unlessCancelled = (/** @type {Promise<any>} */ step) => { step.catch(() => {}); return Promise.race([step, cancelled, crashed]); };
  try {
    // Start only inside the cleanup scope. A nested page can request a
    // range sooner than the timeline. Use the same barrier as the frame.
    ahead = startAhead();
    if (windowsAhead && ahead) prepareLate = file => ahead?.file(file);
    /* A named track that cannot be mixed should be reported before its picture is rendered. */
    if (sourceClips && meta.sounds.some((clip) => (clip.stream ?? 1) > 1)) await unlessCancelled(sourceClips);
    // Normally each worker has a browser. Only the small hardware group above
    // can reuse the probe's GPU without relying on display callbacks.
    if (tuning) surfaceStart = performance.now();
    const another = async () => app?.share() ?? launch({ args: launchArgs });
    const more = pool ? lent.slice(1, workers) : await unlessCancelled(Promise.all(Array.from({ length: d3d12 ? workers : workers - 1 }, async () => {
      if (shareSurface) return browser;
      const b = await another().catch(error => {
        if (d3d12 && !opts.signal?.aborted) throw new SurfaceError('alternate AVC browser unavailable', { cause: error });
        throw error;
      });
      // A sibling launch can fail, or the caller can cancel, before this one resolves.
      // The final cleanup may have already taken its snapshot of the owned browsers.
      if (acceptingBrowsers) browsers.push(b);
      else await b.close().catch(() => {});
      return b;
    })));
    const engines = d3d12 ? more : [browser, ...more];
    // One disconnect listener per browser, one fresh FilmPage context per worker.
    for (const b of new Set(engines)) watch(b);
    /** @type {Map<FilmPage, import('playwright-core').Browser>} */
    const browserOf = new Map();
    /* The film's page loaded once before this (the probe). One that then does not in time came while the computer was
       taken, by the sound's mix more than all (one ffmpeg reading every clip of the film, gigabytes of a long one): that
       is waited for, and the page is loaded once more before the render is given up for it (#899). `spare`: a browser
       more, which the others do without. */
    const openTab = async (b, spare = false) => {
      const load = () => FilmPage.open(b, site.url, entry, { scale, transparent: alpha, pageObserver, pageFacts });
      const tab = await load().catch(async (e) => {
        if (spare || !loadFailed(e)) throw e;
        await Promise.race([audio.catch(() => {}), new Promise((done) => { setTimeout(done, 120_000).unref(); })]);
        if (!acceptingBrowsers || opts.signal?.aborted || !b.isConnected()) throw e;
        return load();
      });
      tabs.push(tab);
      browserOf.set(tab, b);
      return tab;
    };
    // If FFmpeg owns every chunk, the drawing tab is only needed on fallback. Open it
    // after preparing the refused clips so it sees any replacement browser copies.
    const deferTab = !pool && !alpha && !opts.keepsChange && !ahead && !metal && !reuseProbe && !draftProbe
      && workers === 1 && chunks.length > 0 && chunks.every(c => composedPlans.has(c) || plans.has(c));
    const reuseDraft = draftProbe && !copies.size && !asIs.size && !uncopied.length && !unshown.size;
    if (draftProbe) {
      if (reuseDraft) await unlessCancelled(probe.film.ground(true));
      else await probe.film.close();
    }
    // A complex page film can start on its already loaded tab while the other
    // contexts load their scripts and fonts. All workers share the same queue.
    const stagger = reuseProbe && !d3d12 && !metal && !ahead;
    const opening = directGrade || metal || deferTab ? [] : engines.map((b, i) => i === 0 && !d3d12 && (reuseProbe || reuseDraft) ? Promise.resolve(probe.film) : openTab(b, stagger));
    const pages = stagger ? [] : await unlessCancelled(Promise.all(opening));
    if (stagger) for (const ready of opening) ready.catch(() => {});
    const readyTab = async (/** @type {FilmPage} */ tab) => {
      if (ahead) await tab.page.evaluate(() => { if (window.filmHost) window.filmHost.preparingVideo = true; });
      /* a film paints its stage behind its clips (black, or its own background): with alpha, only what the clips draw is kept */
      if (alpha && isFilm) await tab.page.addStyleTag({ content: 'html, body { background: transparent !important; }' });
    };
    await unlessCancelled(Promise.all(pages.map(readyTab)));
    /** @type {Set<FilmPage>} tabs of the browsers that left (encodeAll) */
    const dismissed = new Set();
    prepared(0.93);
    /* master on the graphics chip (a host's `keepsChange`: the processor's master format beside it): the chip's
       encoder holds still a change of a level or two where the picture is flat (a grain, a dither), and a film that
       has one would not be the picture its preview shows. A few moments of it, encoded and compared, tell: such a
       film is encoded by the processor's encoder instead (keeps-change.mjs) */
    /** @type {{ check: Promise<{ kept: boolean }>, abort: AbortController, format: typeof format } | null} a chip master drawn while its check runs */
    let swap = null;
    /** @type {{ page: FilmPage, until: Promise<unknown> } | null} the tab drawing the check's moments, which draws the film's frames once it has told */
    let checkingIn = null;
    if (opts.keepsChange && !clearFormat) {
      const moments = momentsOf(f0, f1);
      /* a film checked before, as it is now (its film, its files, the same encoder): not checked again */
      const book = join(outDir(dir, 'render'), 'keeps-change.json');
      const key = hash(Buffer.from(JSON.stringify([timeline ?? readFileSync(join(root, decodeURI(entry)), 'utf8'), [...used].sort(),
        (composing?.film.layers ?? []).flatMap((l) => (l.file ? [[l.file, signature(l.file)]] : [])), format.video, format.pix, size, fps, moments,
        ...(process.platform === 'win32' ? [HEADLESS_RASTER_VERSION] : [])])));
      /** @type {Record<string, { kept: boolean, alike: number | null, at: number }>} */
      let known = {};
      try { known = JSON.parse(readFileSync(book, 'utf8')); } catch { known = {}; }
      /* a check that failed said nothing of the film (and was once written down as `kept: false`, which sent every
         export of it to the processor after): checked again */
      if (known[key] && !known[key].kept && known[key].alike == null) delete known[key];
      /* each moment made as the export makes it: composed by ffmpeg where the film is, else drawn by a tab */
      const composedAt = (/** @type {number} */ f) => [...composedPlans.keys()].some((c) => f >= c.a && f < c.b);
      /* the moments the tabs would draw are drawn by one tab, one moment after another (three at once in one tab sought
         it back and forth across the film, a minute for the five moments of a film of footage and pages, and a picture
         taken there could be another moment's): the last, which joins the others once the check has told */
      const checkTab = pages[pages.length - 1];
      let drawing = Promise.resolve();
      const framesOf = async (/** @type {number[]} */ run) => {
        if (composing && run.every(composedAt)) {
          const parts = composeParts(composing.film, composing.states, f0, run[0], run[0] + run.length, fps, end, continuous);
          const samples = [];
          for (const { plan } of parts) {
            /** @type {Map<number, string>} */
            const over = new Map();
            for (const pic of plan.pictures) over.set(pic.state, await composing.picture(pic.at, pic.state));
            samples.push(await composeFrames(plan, composing.film, { size, scale, rate, pictures: over }));
          }
          return samples.length === 1 ? samples[0] : { input: samples[0].input, data: Buffer.concat(samples.map((s) => s.data)) };
        }
        const mine = drawing.then(() => drawnFrames(checkTab, run, fps, end));
        drawing = mine.then(() => {}, () => {});
        return mine;
      };
      const drawnMoments = moments.some((run) => !(composing && run.every(composedAt)));
      /* one that fails (a page that throws) is encoded by the processor's encoder, the safe side, and is not written
         down: the next export checks again */
      const checking = known[key] ? Promise.resolve(known[key]) : keepsChange(moments, framesOf, { format }).then((check) => {
        const kept = Object.fromEntries([...Object.entries(known).sort((x, y) => y[1].at - x[1].at).slice(0, 19), [key, { ...check, at: Date.now() }]]);
        try { writeFileSync(book, JSON.stringify(kept)); } catch { /* checked again next time */ }
        return check;
      }, (e) => {
        console.error(`openfilm film render: the check of the chip's encoder failed (${e instanceof Error ? e.message : e}): encoded on the processor`);
        return { kept: false, alike: null };
      });
      checking.catch(() => {});
      /* a film not checked before is checked beside its first frames, on the chip (it is all but always kept: the
         frames go on, and the export moves at once), the tab drawing its moments joining the others after; one that is
         not kept is drawn again with the processor's master. One drawn by a single tab is checked first, and one
         checked before is drawn as it was told */
      if (!known[key] && (!drawnMoments || pages.length > 1)) {
        swap = { check: checking, abort: new AbortController(), format: { ...container, ...opts.keepsChange } };
        if (drawnMoments) checkingIn = { page: checkTab, until: checking };
        void checking.then((c) => { if (!c.kept) swap?.abort.abort(); });
      } else if (!(await unlessCancelled(checking)).kept) {
        format = { ...container, ...opts.keepsChange };
        encoder = encoderOf(format.video);
        onChip = false;
        opts.onEncoder?.(encoder);
      }
    }
    prepared(1);
    const gaveUp = (/** @type {unknown} */ err) => !!chip && onChip && !clear && !opts.signal?.aborted
      && !(err instanceof FootageDecodeError) && /^ffmpeg/.test(err instanceof Error ? err.message : '');
    /**
     * The chunks not there yet, encoded with `f`, each tab taking the next in turn: one that fails stops the others
     * before its error is told. Those drawn with `f` before (a render that stopped) are counted done.
     * @param {typeof format} f @param {boolean} opaque
     */
    const encodeAll = async (f, opaque) => {
      await store.start(settingsFor(f), planned);
      opts.onChunkRoute?.(null);
      const lanes = () => {
        if (process.platform !== 'win32') return 1;
        const { cores, available } = budget();
        return Math.max(1, Math.min(sourceBudget([store.folder]).limit, Math.floor(cores / 2), Math.floor(available / 2 ** 30)));
      };
      const valid = new Set();
      // Mac checkpoints already validate each finalized file's identity in store.done.
      const saved = await checkedParts(chunks, chunks.length > 1 ? lanes() : 1, async c => {
        const file = store.file(c), count = c.b - c.a, signal = checks.signal;
        if (process.platform !== 'darwin' && await framesIn(file, signal) !== count) return false;
        if (!canReuse()) return false;
        if (cudaComposite || main10) {
          try { return await checkedCompositeHash(file, { size, rate, count, signal, hlg }); }
          catch (cause) { throw new CompositeError('unverified CUDA checkpoint', { cause }); }
        } else if (surface) {
          try { return await checkedSurfaceHash(file, { size, rate, count, signal }); }
          catch { throw new SurfaceError('unverified AVC checkpoint'); }
        }
        return true;
      }, { ready: store.done, signal: checks.signal });
      checks.signal.throwIfAborted();
      for (const { chunk: c, result } of saved) {
        if (!canReuse()) break;
        if (!result) continue;
        if (typeof result === 'string') {
          try { acceptStream(result); }
          catch (cause) {
            if (cudaComposite || main10) throw new CompositeError('unverified CUDA checkpoint', { cause });
            throw cause;
          }
        }
        valid.add(c);
        opts.onChunkRoute?.({ from: c.a, to: c.b, route: 'checkpoint', reason: 'completed-chunk', state: 'reused', at: Date.now() });
      }
      const left = chunks.filter(c => !valid.has(c));
      reused = chunks.length - left.length;
      done = total - left.reduce((n, c) => n + c.b - c.a, 0);
      drawn = 0;
      straightFrames = 0;
      composedFrames = 0;
      gradeOverlayFrames = 0;
      d3d11LayerFrames = 0;
      cudaLayerFrames = cudaTurnFrames = cudaScaleFrames = cudaResidentFrames = 0;
      cudaReadCandidates = cudaReadPairs = webgpuScaleFrames = browserFrames = pageFrames = gpuFallbacks = 0;
      phonePeak = phoneThrottled = alternateFailures = alternateProbes = 0;
      balancedChunks = drawingWaits = 0;
      clock.pageEvents = clock.eventFrames = clock.regionFrames = clock.regionPixels = clock.sheets = 0;
      let kept = store.private ? 0 : done;
      opts.onKept?.(kept, store.folder);
      /* a chunk whole: there for a render that goes on from here, should this one stop */
      const finished = async (/** @type {typeof chunks[number]} */ c) => {
        if (await store.finished(c, used)) opts.onKept?.(kept += c.b - c.a, store.folder);
      };
      told = Math.floor((done / total) * 10);
      if (reused && !opts.onProgress && !process.stderr.isTTY) says(`  ${done} of ${total} frames were drawn by a render that stopped: drawing the rest`);
      if (done) opts.onProgress?.(done, total);
      rateParts.clear();
      if (directGrade) {
        const { gop, bits, quality, parts } = directGrade;
        const byStart = new Map(parts.map(part => [part.a, part]));
        for (const chunk of left) {
          const { a, b } = chunk;
          const part = byStart.get(a);
          const { plan } = part;
          let reported = 0;
          try {
            const ok = await directGrade.encode(part, store.drawing(chunk), {
              signal: opts.signal, quality, gop, bits, onFrames(n) {
                while (reported < Math.min(n, b - a - 1)) { progress(); reported++; }
              },
            });
            if (!ok) throw new Error('grade comparison failed');
            opts.signal?.throwIfAborted();
          } catch (error) {
            opts.signal?.throwIfAborted();
            if (/no space left on device|not enough space on the disk|\bENOSPC\b/i.test(String(error))) throw error;
            throw new GradeDeliveryError('direct grade refused', { cause: error });
          }
          await finished(chunk);
          while (reported < b - a) { progress(); reported++; }
          if (directGrade.device === 'cuda') {
            cudaResidentFrames += b - a;
            if (plan.scaled) cudaScaleFrames += b - a;
            if (plan.turn) cudaTurnFrames += b - a;
          }
          composedFrames += b - a;
          if (part.layer) gradeOverlayFrames += b - a;
          opts.onChunkRoute?.({ from: a, to: b, route: 'compose', reason: directGrade.device + '-grade', state: 'completed', at: Date.now() });
        }
        // The concatenated AVC track has one decoder configuration. Verify
        // it across independently encoded shots, including resumed chunks.
        if (parts.length > 1) {
          try {
            const hashes = await checkedParts(chunks, lanes(), c => checkedSurfaceHash(store.file(c),
              { size, rate, count: c.b - c.a, signal: checks.signal }), { signal: checks.signal });
            for (const { result } of hashes) acceptStream(result);
          } catch (error) {
            checks.signal.throwIfAborted();
            opts.signal?.throwIfAborted();
            throw new GradeDeliveryError('grade stream mismatch', { cause: error });
          }
        }
        return;
      }
      const stop = new AbortController();
      const quit = () => stop.abort();
      opts.signal?.addEventListener('abort', quit, { once: true });
      /* a chip master whose check found it would not keep the film: stopped, to be drawn again on the processor */
      const swapped = swap?.abort.signal;
      swapped?.addEventListener('abort', quit, { once: true });
      /* the chunks that are footage alone are read straight from their files, one after another, while the browsers
         draw the others. One ffmpeg fails at is drawn in a browser after all, with the rest */
      const read = left.filter((c) => plans.has(c) || composedPlans.has(c));
      for (const c of read) left.splice(left.indexOf(c), 1);
      /** @type {Promise<void>[]} every chunk's encoding, to be waited for when a render stops */
      const encodes = [];
      /* a chunk's encoder finishes its last frames while its browser draws the next chunk. x264 holds back as many as
         it looks ahead (fifty at `slow`), so a chunk is mostly encoded once its last frame is in: at 4K that kept each
         browser idle ten seconds and more after every chunk, a third of an export. One encoder at most finishes behind
         the one being fed: the frames it holds are what it weighs (near 3 GB at 4K), and a new one holds few at first */
      const refusedBy = new Map();
      /** A host can preserve where a failed render stopped, even if this process never returns a result. */
      const entered = (c, route, reason) => {
        if (!opts.onChunkRoute) return;
        const segment = { from: c.a, to: c.b, route, reason };
        opts.onChunkRoute({ ...segment, state: 'started', at: Date.now() });
        return (state) => opts.onChunkRoute({ ...segment, state, at: Date.now() });
      };
      const browserReason = !isFilm ? 'standalone-page' : alpha ? 'alpha' : opts.ranges ? 'selected-ranges'
        : samples > 1 ? 'motion-sampling' : 'no-compatible-footage-plan';
      // A lone encoder with ample memory can use the whole CPU. Parallel x264 instances
      // would each allocate a full set of frame buffers for every core.
      const boundThreads = process.platform === 'win32' && (pool || most > 1 || budget().available < RESERVE + peakWorkerMemory(size))
        && encoderOf(f.video) === 'libx264' && !f.video.some(arg => /^-threads(:v)?$/.test(arg));
      const delivery = (c) => {
        // Every pipe starts with its own key frame. Preserve page cuts within the chunk.
        const keys = encoderOf(f.video) === 'h264_videotoolbox'
          ? pageCuts.filter(frame => frame > c.a && frame < c.b).map(frame => (frame - c.a) / fps) : [];
        const withCuts = (video) => keys.length ? [...video, '-force_key_frames', keys.join(',')] : video;
        const picture = boundThreads ? { ...f, video: [...f.video, '-threads:v', '4'] } : !keys.length ? f : { ...f, video: withCuts(f.video),
          ...(f.ceiling ? { ceiling: { ...f.ceiling, video: withCuts(f.ceiling.video) } } : {}) };
        const rateFile = metal && !mixed && f.ceiling && !singleNVENC(f) && !reused ? join(work, 'drawing-rate-' + c.a + '.mp4') : undefined;
        return { picture, rateFile };
      };
      const gate = (autoDraw || autoSurface) && workers > 1 && !read.length && left.length > workers
        ? drawingGate(workers, stop.signal, undefined, autoSurface) : null;
      /* how many browsers draw. With Auto one leaves as its chunk ends, while little memory is left (never the first,
         which the rest of the render uses), and one more joins once there is room for it (`oneMore`), while at most half
         as many draw as the processor takes: past that one more gains little, and nothing on a busy computer */
      let crew = engines.length - dismissed.size;
      /* the compositor writes a film's parts itself once a check of half a second has passed (metal-delivery.mjs). One this
         short does not win that back: left unsaid, its parts go through ffmpeg */
      const singlePart = total <= 600 ? undefined : chunks.length === 1;
      /** A part drawn by a window of the app's browser: encoded where its pictures are, or as any other where that fails. */
      const handed = async (part, sourceFrame, picture, paint) => {
        let told = 0;
        const { error } = await encodePages(part, { fps, rate, duration: end, first: f0, ahead, format: picture, signal: stop.signal, sourceFrame, clock,
          singlePart, encoderTimeoutMs: opts.encoderTimeoutMs, onFrame: () => { told++; progress(); } });
        if (!error) { pageFrames += part.b - part.a; return 0; }
        stop.signal.throwIfAborted();
        if (opts.encoderMode === 'apple-only' && (told || failureOf(error) === 'encoder')) throw error;
        console.error(`openfilm film render: ${error instanceof Error ? error.message : error}: its pictures are encoded one by one`);
        if (told) unprogress(told);
        return paint(false);
      };
      const draw = (/** @type {FilmPage} */ film, pending = left) => async () => {
        const next = () => pending.shift() ?? (follows ? left.shift() : undefined);
        const svgWarm = svgCapture?.single && !eventPages && (reuseProbe || (!pagesOnly && !metal && !surface && scale === 1))
          ? { next: -1, overlay: !pagesOnly } : null;
        const itsBrowser = browserOf.get(film);
        const sharedTab = shareSurface && itsBrowser === browser && film !== pages[0];
        let leaves = false;
        /** @type {Promise<void> | null} */
        let behind = null;
        const drawChunk = async (chunk) => {
          if (ahead) await ahead.at(chunk.a / fps);
          if (stop.signal.aborted) return;
          const fallback = browserReason === 'no-compatible-footage-plan'
          ? unsupported.find(layer => layer.from <= (chunk.b - 1) / fps && layer.to > chunk.a / fps)?.reason : undefined;
          if (surface) {
            const finish = entered(chunk, 'browser', 'webcodecs');
            const result = await encodeSurface({
              film, file: store.drawing(chunk), a: chunk.a, b: chunk.b, rate, config: surface, format: f, d3d12,
              requireBackground: unpacedSurface, sharedVideo: autoSurface && shareSurface,
              background: separateBackground && { root, entry, plain, graded, grade, end, index: windowsIndex, played: async file => {
                const copy = copies.get(file);
                // The folder server can remux a short, partially tagged AVC
                // before the first GET. Index that exact version, never the
                // original byte offsets against the tagged replacement.
                if (!copy && process.platform === 'win32') await preparePreviewMatrix(file, root);
                const path = asIs.get(copy ?? file) ?? copy
                  ?? (process.platform === 'win32' ? readyPreviewMatrix(file, root) : null) ?? file;
                return partialCopy(path) ? null : path;
              } },
              signal: stop.signal, timeoutMs: opts.encoderTimeoutMs, progress,
              seek: async (frame, handle) => {
                const time = Math.min(frame / fps, end - 1e-4);
                if (ahead) await ahead.at(time);
                const start = performance.now();
                await pageRead(film.seek(time, { sample: 0, samples: 1, surface: handle }), stop.signal);
                if (handle && film.pageReveals) throw new SurfaceError('authored video requires a presentation check');
                clock.seeks++;
                clock.seekMs += performance.now() - start;
              },
              referenceAt: async () => {
                const start = performance.now();
                const image = await pageRead(film.capture({ format: 'png' }), stop.signal);
                clock.captures++;
                clock.captureMs += performance.now() - start;
                return image;
              },
            }).catch(error => {
              if (unpacedSurface && error instanceof SurfaceError && !stop.signal.aborted)
                throw new PacedVideoRequired(probe, error);
              throw error;
            });
            if (site.usedExternal() || film.problems.length) throw new SurfaceError('unverified page sources');
            acceptStream(result.hash);
            surfaceLog.surfaceFrames += result.count;
            surfaceLog.surfaceBytes += result.bytes;
            surfaceLog.surfaceChecks += result.checks;
            surfaceLog.surfaceVideoFrames += result.videoFrames;
            surfaceLog.surfaceVideoFallbacks += result.videoFallbacks;
            surfaceLog.surfaceGradedFrames += result.gradedFrames;
            progress();
            await finished(chunk);
            finish?.('completed');
            return;
          }
          const finishRoute = entered(chunk, 'browser', refusedBy.get(chunk) ?? fallback ?? (pagesOnly ? 'authored-page' : browserReason));
          let drawn = () => {};
          const allDrawn = new Promise((r) => { drawn = () => r(undefined); });
          /* the one behind failing stops this one at its next frame, with that one's error */
          const failed = behind?.then(() => new Promise(() => {}));
          failed?.catch(() => {});
          const { picture, rateFile } = delivery(chunk);
          const part = { film, a: chunk.a, b: chunk.b, file: store.drawing(chunk), rateFile,
            svgWarm: svgWarm && !site.usedExternal() ? svgWarm : null };
          const sourceFrame = selection ? (/** @type {number} */ frame) => selectionFrame(selection.spans, frame) : (/** @type {number} */ frame) => frame;
          const paint = (/** @type {false|'static'|'css'} */ sparse) => encode(part, { fps, rate, samples, shutter, alpha, duration: end, first: f0, ahead, format: browserFormat(picture), onFrame: progress, still: alpha || opts.fine ? 'png' : 'jpeg', opaque, signal: stop.signal, frameHolds: cameraFrames ?? frameHolds, holdStill: holdStill && !cameraFrames, encoderTimeoutMs: opts.encoderTimeoutMs,
            eventPages: sparse,
            draftVideo: reuseDraft && film === probe.film,
            sourceFrame, drawn, failed, clock });
          const encoded = (handsOver(film) ? handed(part, sourceFrame, picture, paint) : paint(site.usedExternal() ? false : eventPages))
            .catch(error => {
              if (!(error instanceof EventFilterError) || stop.signal.aborted) throw error;
              return paint(false);
            })
            .then(async (held) => {
              heldFrames += held;
              if (rateFile && await framesIn(rateFile, stop.signal) === chunk.b - chunk.a) rateParts.set(chunk, rateFile);
              return finished(chunk);
            })
            .then(() => finishRoute?.('completed'));
          encoded.catch(() => {});
          encodes.push(encoded);
          await Promise.race([allDrawn, encoded]);
          await behind;
          // Drain the current encoder before starting the next one if the estimate no longer fits.
          if (process.platform === 'win32' && budget().available < RESERVE + each) await encoded;
          behind = encoded;
        };
        for (let c = next(); c && !stop.signal.aborted; c = leaves ? undefined : next()) {
          if (gate) await gate.take();
          try { await drawChunk(c); } finally { gate?.release(); }
          leaves = follows && crew > 1 && itsBrowser !== undefined && (itsBrowser !== browser || sharedTab)
            && (memoryShort(budget()) || !!app?.crowded);
        }
        // A Metal worker calls draw for one chunk at a time. It is still working after that chunk.
        if (metal) return behind;
        crew--;
        if (leaves) {
          resized = true;
          left.unshift(...pending.splice(0));
          dismissed.add(film);
          gate?.resize(crew);
          drawWith(crew);
        }
        await behind;
        if (!leaves || !itsBrowser) return;
        if (sharedTab) return film.close().catch(() => {});
        unwatch.get(itsBrowser)?.();
        itsBrowser.close().catch(() => {});
      };
      // A rejected source needs the same color and seek preparation as the
      // regular browser route. Serialize only that work, once per source.
      const preparedFiles = new Set();
      let preparing = Promise.resolve();
      /* On a Mac the browser is given a copy of what it was planned to draw of each file, not of all the film plays: the
         rest is composed natively. A part the chip then refuses needs more of such a file than its copy holds: it waits
         (`late`) until no tab plays that copy, and is drawn from one of all the film plays (`partly` null by then). */
      if (mixed) await Promise.allSettled(pages.map(tab => tab.close())); // those of a pass before this one
      const toDraw = mixed && film ? left.filter(c => c.mode === 'browser') : [];
      let partly = toDraw.length ? filmVideoParts(root, film, { ...source, renderRanges: toDraw.map(c => [c.a / fps, c.b / fps]) }) : null;
      const late = new Set();
      const prepareBrowser = (c) => {
        const waiting = gradesWait ? filmGrades(root, film, { ...source, renderRanges: [[c.a / fps, c.b / fps]] })
          .map(({ wanted: _, ...grade }) => grade).filter(g => !preparedFiles.has(gradeKey(g.file, g.luts, false, g.range, g.treat))) : [];
        for (const g of waiting) preparedFiles.add(gradeKey(g.file, g.luts, false, g.range, g.treat));
        const plays = file => !preparedFiles.has(file) && (!gradesWait || plain.has(file) || ungraded.includes(file));
        if (waiting.length || [...c.files].some(plays)) {
          preparing = preparing.then(async () => {
            const signal = stop.signal;
            signal.throwIfAborted();
            const failed = ungraded.length;
            for (const [key, copy] of waiting.length ? await startGrades(waiting, root, signal) : []) graded.set(key, copy);
            uncopied.push(...ungraded.slice(failed));
            signal.throwIfAborted();
            const files = [...c.files].filter(plays);
            for (const file of files) {
              preparedFiles.add(file);
              for (const given of mixed ? [copies, asIs] : []) if (partialCopy(given.get(file) ?? '')) given.delete(file);
            }
            if (!files.length) return;
            const parts = partly && played ? new Map([...played, ...partly]) : played;
            const ready = opts.seekable === false ? new Map() : await browserCopies(browser, site.url, root, files,
              { signal, requirePlayable: true, normalizeCameraFields: true, slow: total >= fps * 2, failed: copyFailed, played: parts });
            const colors = await asIsCopies(files, root, { copies: ready, played: parts, pageOriginals, signal, failed: copyFailed });
            signal.throwIfAborted();
            for (const [file, copy] of ready) copies.set(file, copy);
            for (const [file, copy] of colors) asIs.set(file, copy);
            // A page of the film that plays such a file too is given all of it, made when it asks.
            for (const [file, copy] of ready) if (partialCopy(copy) && colors.has(copy) && !colors.has(file)) pageOriginals?.add(file);
            for (const file of files) examined.add(file);
          });
        }
        return preparing;
      };
      let helperMissing = false;
      /* `beside`: composes native parts alone, while the browsers' own loops take whatever comes next; one the chip
         refuses it still draws, in a tab of the first browser */
      const drawWindow = async (engine, beside = false) => {
        let overlays, painter, stage;
        let remaining = 0, reserved;
        const capture = c => overlays?.draw(c.a, c.b, c.b - c.a > 64);
        let leaves = false;
        const next = () => {
          if (beside) {
            const i = helperMissing ? -1 : left.findIndex(c => c.mode === 'metal');
            return i < 0 ? undefined : left.splice(i, 1)[0];
          }
          // Yield between complete jobs only. The first browser also owns the timeline probe.
          if (adaptiveMetal && left.length && crew > 1 && engine !== browser && (memoryShort(budget()) || app?.crowded)) {
            leaves = true;
            drawWith(--crew);
            return;
          }
          return left.shift();
        };
        try {
          for (let c = beside ? next() : left.shift(); c && !stop.signal.aborted; c = reserved?.chunk ?? next()) {
            const pending = reserved;
            reserved = undefined;
            const captured = pending && await pending.ink;
            if (c.mode !== 'browser' && !helperMissing && !late.has(c)) {
              const finish = entered(c, 'composition', cudaComposite ? 'cuda' : windowsGPU ? 'webgpu' : drawingChip ? 'compose' : c.mode === 'motion' ? 'metal-motion' : 'metal');
              let made = 0;
              let ok = false;
              try {
                // Compile on each engine while its overlay is being drawn.
                if (windowsGPU && !cudaComposite && remaining < c.b - c.a) {
                  await stage?.close();
                  stage = engine === browser && windowsStage ? windowsStage : prepareWindows(engine, size.w, size.h);
                  if (engine === browser) windowsStage = undefined;
                  remaining = metal.gpuLimit;
                }
                const plan = await sampleMetal(metal, c, stop.signal);
                if (plan && (!draftLayer || plan.movies.length === 1)) {
                  for (const { file } of plan.movies) onSource(file, file);
                  if (c.pages && overlays === undefined) overlays = await metalPages({
                    browser: engine, site, entry, scale, fps, end, signal: stop.signal, expected: metal.expected,
                    onCapture(ms) { clock.overlayCaptures++; clock.overlayCaptureMs += ms; },
                    ...(windowsGPU ? { measured: probe.film.page } : {}) });
                  const ink = pending ? captured : !c.pages ? {} : overlays?.live ? { live: overlays.live(c.a, c.b) } : await capture(c);
                  if (ink) {
                    const { picture, rateFile } = delivery(c);
                    const how = { rate, format: picture, rateFile, onFrame: () => { made++; progress(); },
                      signal: stop.signal, timeoutMs: opts.encoderTimeoutMs };
                    if (windowsGPU) {
                      remaining -= c.b - c.a;
                      const encoding = cudaComposite
                        ? encodeCuda({ ...plan, ...ink }, store.drawing(c), { ...how, windowsIndex, acceptStream, seeking: opts.seeking })
                        : encodeWindows({ ...plan, ...ink }, store.drawing(c), { ...how, browser: engine, stage, reuse: true, windowsIndex });
                      encodes.push(encoding.catch(() => {}));
                      // The compositor and the overlay tab have separate contexts. Give
                      // each tab at most one future window, keeping the tail available
                      // to workers finishing earlier and respecting the PNG memory cap.
                      if (overlays && left.length >= engines.length && left[0].pages && left[0].mode !== 'browser'
                          && !helperMissing && !stop.signal.aborted && budget().available > RESERVE + engines.length * 128 * 1024 ** 2) {
                        const chunk = left.shift();
                        clock.overlayPrefetches++;
                        reserved = { chunk, ink: capture(chunk) };
                        reserved.ink.catch(() => {});
                      }
                      const scaled = await encoding;
                      webgpuScaleFrames += scaled;
                    } else {
                      const target = draftLayer ? layerFormat(out, size, total, chunks.length === 1 && stagedLayer) : picture;
                      const coverage = await encodeMetal({ ...plan, ...ink, draftLayer }, store.drawing(c), { ...how, format: target, singlePart });
                      if (coverage) coverageByChunk.set(c, coverage);
                    }
                    if (rateFile) rateParts.set(c, rateFile);
                    ok = true;
                  }
                }
              } catch (error) {
                stop.signal.throwIfAborted();
                if (opts.encoderMode === 'apple-only' && (made || failureOf(error) === 'encoder' || /hardwareDecoderRequired|invalidClock|missingPicture/.test(error.message))) throw error;
                if (cudaComposite) throw new CompositeError('CUDA composition failed: ' + error.message, { cause: error });
                if (nvencBusy(encoder, error)) throw new Error('ffmpeg: ' + error.message, { cause: error });
                if (error instanceof PagePlanningTimeout) throw error;
                // Nor is a chip that gave up every part so far asked for them all.
                if (windowsGPU || error?.code === 'ENOENT' || error?.code === 'EACCES' || (drawingChip && gpuFallbacks > 1 && !composedFrames)) helperMissing = true;
              }
              if (ok) {
                await finished(c);
                composedFrames += c.b - c.a;
                finish?.('completed');
                continue;
              }
              if (cudaComposite) throw new CompositeError('CUDA composition plan unavailable');
              if (made) unprogress(made);
              gpuFallbacks++;
              finish?.('fallback');
            }
            refusedBy.set(c, c.mode === 'browser' ? 'stage-effects' : windowsGPU ? 'webgpu-fallback' : drawingChip ? 'compose-fallback' : 'metal-fallback');
            stop.signal.throwIfAborted();
            if (c.mode !== 'browser' && [...c.files].some(file => partly?.has(file))) { late.add(c); continue; }
            await prepareBrowser(c);
            stop.signal.throwIfAborted();
            if (!painter) {
              painter = await openTab(engine);
              if (alpha && isFilm) await painter.page.addStyleTag({ content: 'html, body { background: transparent !important; }' });
              // Its later parts' footage is not ready yet: it opens a video when it is drawn, not ahead of it.
              if (mixed) await painter.page.evaluate(() => { if (window.filmHost) window.filmHost.preparingVideo = true; });
              pages.push(painter);
            }
            await draw(painter, [c])();
            browserFrames += c.b - c.a;
          }
        } finally { await Promise.all([overlays?.close(), stage?.close(), reserved?.ink.catch(() => {})]); }
        if (beside) return;
        if (!leaves) { crew--; return; }
        if (painter) pages.splice(pages.indexOf(painter), 1);
        engines.splice(engines.indexOf(engine), 1);
        unwatch.get(engine)?.();
        engine.close().catch(() => {});
      };
      /** @type {{ a: number, b: number }[]} */
      const refused = [];
      /** @type {Map<string, string>} the captions' pictures made so far, by the cues in them */
      const pictures = new Map();
      /* the pages' pictures over the composed chunks, drawn one after another from now on, while the first are composed */
      if (composing) for (const c of read) for (const pic of composedPlans.get(c)?.pictures ?? []) composing.picture(pic.at, pic.state, !main10).catch(() => {});
      /* the chunks read or composed here, each by an ffmpeg of its own. With the graphics chip's encoder (its own
         circuit) the processor's share is the filters, and a few run at once; x264 and x265 take every core alone,
         and two at once come to less than one (a 4K master: 11 frames a second against 13) */
      const readQueue = [...read];
      /* (footage read straight draws its captions' pictures in one page as it goes: one at a time) */
      const widest = read.reduce((n, c) => {
        const plan = composedPlans.get(c);
        return plan ? Math.max(n, composeInputs(plan)) : n;
      }, 1);
      // (Apple Silicon decodes on its media engine, so its inputs open at once are bounded by the memory they hold,
      // below, not by their number)
      const mac = process.platform === 'darwin' && process.arch === 'arm64';
      let together = composing && /videotoolbox|nvenc|qsv|amf|mf$/.test(encoderOf(f.video)) ? Math.max(1, Math.min(3, Math.floor(machine().cores / 2), mac ? 3 : Math.floor(COMPOSE_INPUTS / widest))) : 1;
      if (process.platform === 'win32' && composing && /_(amf|nvenc|qsv)$/.test(encoderOf(f.video))
        && !plans.size && composedPlans.size > 1 && size.w * size.h <= 1920 * 1080) {
        together = phoneWorkers(together, [...composedPlans.values()], budget());
      }
      // Reserve room for browser encoders before starting any parallel readers. When
      // the browsers need every slot, finish the footage before drawing the rest.
      const readerSlots = process.platform === 'win32' && read.length ? browserCount(total) - (left.length ? workers : 0) : Infinity;
      together = Math.min(together, opts.startWith ?? Infinity, Math.max(1, readerSlots));
      const storage = process.platform === 'win32' && composing && readQueue.length > 1
        ? sourceBudget(new Set(composing.film.layers.flatMap(l => l.kind === 'video' && l.file ? [l.file] : [])))
        : { limit: 3, fast: false };
      if (main10) {
        // The title page is shared. Each native encoder uploads only one title at a time
        // (composite.h), but the host keeps all titles. Reserve both budgets separately.
        together = 1;
        if (storage.fast && nativeLoad && budget().cores >= 8 && !left.length && !plans.size) {
          const units = [...composedPlans.values()].map(plan => Math.ceil(composeMemory(
            { ...plan, pictures: plan.pictures.slice(0, 1) }, size, true) / (256 * 1024 ** 2))).sort((a,b) => b - a);
          if (units.length >= 2 && fitsPair(units[0], units[1], nativeLoad)) {
            together = Math.max(1, Math.min(2, opts.startWith ?? Infinity, Number(opts.workers ?? 2)));
          }
        }
      }
      together = Math.min(together, storage.limit);
      // Three 4K parts composed at once took 2–4 GB each, and the machine's memory with them (#646). As many start as
      // the memory free now holds (composeMemory), past what is kept for the person's own apps and the browsers beside.
      const heaviest = Math.max(0, ...read.flatMap((c) => { const p = composedPlans.get(c); return p ? [composeMemory(p, size, !!main10)] : []; }));
      const room = heaviest && (mac || together > 1) ? budget().available - RESERVE - (left.length ? workers * each : 0) : 0;
      if (together > 1 && heaviest) together = Math.min(together, Math.max(1, Math.floor(room / heaviest)));
      // Where not even one fits, a dense graph keeps to a few threads there too, and its decoders' memory with them.
      const roomy = mac && heaviest > 0 && room >= heaviest;
      const phone = process.platform === 'win32' && together === 2 && !left.length && !plans.size && !pool
        && !opts.partSeconds && readQueue.length >= 4 && size.w * size.h <= 1920 * 1080 && encoderOf(f.video).endsWith('_nvenc')
        ? phoneSample(composedPlans.values()) : undefined;
      const feedback = phoneFeedback(fps);
      // Dense UHD cuts would otherwise serialize the whole queue on the widest
      // graph. Keep the per-graph input limit and the global session reservation.
      // A single complex cut can otherwise serialize a whole 4K edit. Charge
      // each graph separately, including all its overlays, and cap at two.
      const uhd = size.w * size.h > 1920 * 1080;
      const cost = c => {
        const plan = composedPlans.get(c);
        return uhd ? uhdReaders(plan, plan ? composeMemory(plan, size) : 0) : nv12Readers(plan);
      };
      const adaptive = !main10 && process.platform === 'win32' && together === 1 && !left.length && !plans.size && !pool
        && readQueue.length >= 3 && encoderOf(f.video).endsWith('_nvenc')
        && (!uhd || (storage.fast && size.w * size.h <= 4096 * 2160 && composing?.film.cudaFit
          && !opts.partSeconds && budget().available >= RESERVE + 2 * heaviest))
        && readerSlots >= 2 && budget().cores >= 8 && budget().available >= 6 * 2 ** 30 && readQueue.every(c => cost(c) > 0);
      let lostSurfaces = false;
      const readOne = async (queue = readQueue, alternate = /** @type {string[] | undefined} */ (undefined)) => {
        for (let c = queue.shift(); c; c = queue.shift()) {
          if (stop.signal.aborted) return;
          const made = composedPlans.get(c);
          /* its frames counted as ffmpeg writes them, so the export's progress moves with them (not a part at a time);
             taken back when the part is drawn in the browser after all */
          let told = 0;
          const tell = (/** @type {number} */ n) => { for (const upTo = Math.min(n, c.b - c.a); told < upTo; told++) progress(); };
          const untell = () => { if (told) unprogress(told); told = 0; };
          if (made && composing) {
            const finishRoute = entered(c, 'composition', main10 ? 'cuda-main10' : 'validated-layer-plan');
            let cached = false;
            /* composed here: the pages' pictures over it, each drawn once, alone, the first time it is on */
            try {
              const over = new Map();
              for (const pic of made.pictures) {
                const picture = composing.picture(pic.at, pic.state, !main10);
                // The native camera indexes and display tables can load while Chromium paints the titles.
                over.set(pic.state, main10 ? picture : await picture);
              }
              const how = { size, scale, rate, format: f, pictures: over, signal: stop.signal, onFrames: tell, roomy };
              if (main10) {
                await main10(made,store.drawing(c),{...how,acceptStream,timeoutMs:opts.encoderTimeoutMs,seeking:opts.seeking});
              } else if (composeInputs(made) > COMPOSE_INPUTS) {
                const parts = composeParts(composing.film, composing.states, f0, c.a, c.b, fps, end);
                await composeWindow(parts, composing.film, store.drawing(c), { ...how, encoderTimeoutMs: opts.encoderTimeoutMs });
              } else {
                let cuda = false;
                const began = performance.now();
                cached = await compose(made, composing.film, store.drawing(c), { ...how, repeat, encoderTimeoutMs: opts.encoderTimeoutMs,
                  alternate, onAlternateFailure: () => { alternateFailures++; },
                  onSurfaces: (n, device, turns, scales, resident = 0) => {
                    cudaResidentFrames += resident;
                    cudaTurnFrames += turns;
                    cudaScaleFrames += scales;
                    if (phone) feedback.record(made.frames, performance.now() - began, device === 'd3d11va');
                    if (device === 'cuda') { cudaLayerFrames += n; cuda = true; }
                    else d3d11LayerFrames += n;
                  } });
                if (!cached && !cuda && !alternate) lostSurfaces = true;
              }
            } catch (e) {
              if (main10 && !stop.signal.aborted) throw new CompositeError('Main 10 composition failed: '+e.message,{cause:e});
              if (stop.signal.aborted || e instanceof FootageDecodeError || (process.platform === 'win32' && nvencBusy(encoder, e))
                || (opts.encoderMode === 'apple-only' && (told || failureOf(e) === 'encoder'))) throw e;
              untell();
              finishRoute?.('fallback');
              if ((onChip || opts.hardwareStallFallback) && e instanceof RepeatedEncoderStall) throw e;
              refusedBy.set(c, 'composition-failed');
              lostSurfaces = true;
              refused.push(c);
              continue;
            }
            for (const l of made.pieces) if (l.layer.file && !used.has(l.layer.file)) used.set(l.layer.file, signature(l.layer.file));
            await finished(c);
            finishRoute?.(cached ? 'cached' : 'completed');
            composedFrames += c.b - c.a;
            tell(c.b - c.a);
            continue;
          }
          const plan = /** @type {import('./direct.mjs').Plan} */ (plans.get(c));
          const finishRoute = entered(c, 'direct', 'validated-footage-plan');
          let cached = false;
          try {
            /* the captions over it: each set of cues drawn once, alone, the first time it is on */
            for (const over of plan.overlays) {
              if (pictures.has(over.key)) continue;
              const alone = await captionPage(scale);
              await alone.seek(Math.min(over.at / fps, end - 1e-4));
              const picture = join(work, `captions-${pictures.size}.png`);
              writeFileSync(picture, await alone.capture({ format: 'png' }));
              pictures.set(over.key, picture);
            }
            cached = await straight(plan, store.drawing(c), { repeat: longPlans && !longPlans.has(plan) ? null : repeat, size, rate, ground: /** @type {import('./direct.mjs').Layers} */ (footage).ground, format: f, pictures, signal: stop.signal, onFrames: tell, encoderTimeoutMs: opts.encoderTimeoutMs });
          } catch (e) {
            if (stop.signal.aborted || e instanceof FootageDecodeError || (process.platform === 'win32' && nvencBusy(encoder, e))
              || (opts.encoderMode === 'apple-only' && (told || failureOf(e) === 'encoder'))) throw e;
            untell();
            finishRoute?.('fallback');
            if ((onChip || opts.hardwareStallFallback) && e instanceof RepeatedEncoderStall) throw e;
            refusedBy.set(c, 'direct-read-failed');
            refused.push(c);
            continue;
          }
          for (const file of plan.files) if (!used.has(file)) used.set(file, signature(file));
          await finished(c);
          finishRoute?.(cached ? 'cached' : 'completed');
          straightFrames += c.b - c.a;
          tell(c.b - c.a);
        }
      };
      const readers = Array.from({ length: adaptive || phone ? 0 : Math.min(together, readQueue.length) }, () => readOne());
      if (adaptive) cudaReadCandidates = readQueue.length;
      const startRead = (c, alternate = /** @type {string[] | undefined} */ (undefined)) => {
        const reader = readOne([c], alternate);
        readers.push(reader);
        return reader;
      };
      const reading = phone ? runPhone(readQueue, startRead,
        () => ({ primary: cudaLayerFrames > 0, failed: alternateFailures > 0 || lostSurfaces, ...feedback.read() }),
        signal => verifiedMain10(phone, signal), storage.fast && readerSlots >= 3, stop.signal,
        c => composedPlans.get(c)?.pieces.filter(v => v.layer.kind === 'video').length ?? 0)
        .then(({ peak, throttled, testing }) => { phonePeak = peak; phoneThrottled = throttled; alternateProbes = Number(testing); })
        : adaptive ? runReadPairs(readQueue, startRead, cost, () => cudaLayerFrames > 0 && !lostSurfaces, stop.signal, undefined,
          Math.min(storage.limit, readerSlots, uhd ? 2 : 3)).then(count => { cudaReadPairs = count; })
        : Promise.all(readers).then(() => {});
      const drawing = () => pages.filter((film) => !dismissed.has(film));
      const balanced = gate && !stagger && (!ahead || windowsAhead) && !checkingIn && source?.timeline && drawStorage?.fast
        ? pageQueues(left, drawing().length, fps, source.timeline) : undefined;
      /* each chunk in one browser's own queue: one that leaves gives back what is in its */
      if (balanced) balancedChunks = left.splice(0).length;
      // A native part needs no browser of its own, only its captions a tab: a film of them alone has one browser.
      const natives = mixed && !draftLayer && opts.workers == null ? left.filter(c => c.mode === 'metal').length : 0;
      const extra = natives > 1 ? Math.min(nativeTogether(size, natives, budget()), opts.startWith ?? Infinity) - engines.length : 0;
      const runs = metal ? [...engines.map(engine => drawWindow(engine)), ...Array.from({ length: Math.max(0, extra) }, () => drawWindow(browser, true))]
        : stagger ? opening.map((ready, i) => ready.then(page => {
          if (!pages.includes(page)) pages.push(page);
          return dismissed.has(page) ? undefined : draw(page)();
        }, e => {
          /* a browser more whose page did not load is no failure, as one that does not start later (oneMore): the first,
             whose page is there, draws what is left */
          if (!i || !loadFailed(e)) throw e;
          drawWith(--crew);
          unwatch.get(engines[i])?.();
          engines[i].close().catch(() => {});
        }))
        : [...drawing().map(async (film, i) => {
          if (readerSlots <= 0) await reading;
          if (checkingIn?.page === film) await checkingIn.until;
          await draw(film, balanced?.[i])();
        }), reading];
      let joining = false;
      const oneMore = async () => {
        joining = true;
        /* a browser more that does not start is no failure: the others draw on */
        const joined = await another().then(async (b) => {
          if (!acceptingBrowsers) return void await b.close();
          browsers.push(b);
          try {
            // drawWindow opens its own painter after the chunk's video copies are ready.
            const opened = adaptiveMetal ? null : await openTab(b, true);
            if (opened) await readyTab(opened);
            watch(b);
            engines.push(b);
            if (opened) {
              if (stagger) opening.push(Promise.resolve(opened));
              pages.push(opened);
            }
            return { browser: b, tab: opened };
          } catch { await b.close(); }
        }).catch(() => undefined).finally(() => { joining = false; });
        if (!joined || !left.length || stop.signal.aborted) return;
        resized = true;
        drawWith(++crew);
        gate?.resize(crew);
        if (adaptiveMetal) await drawWindow(joined.browser);
        else await draw(joined.tab)();
      };
      /** @type {(e: unknown) => void} */
      let fail = () => {};
      const failing = new Promise((_, no) => { fail = no; });
      const growAfter = opts.growAfterMs ?? 10_000;
      const growFrom = Date.now() + growAfter;
      const growing = (follows || adaptiveMetal) && !balanced ? setInterval(() => {
        if (joining || crew * 2 > most || Date.now() < growFrom) return;
        if (left.reduce((n, c) => n + c.b - c.a, 0) < FRAMES_PER_WORKER * (crew + 1) || !moreWorkers(crew, most, each, budget())) return;
        const run = oneMore();
        run.catch(fail);
        runs.push(run);
      }, Math.min(10_000, growAfter)) : undefined;
      const all = async () => { for (let n = 0; n < runs.length;) { n = runs.length; await Promise.all(runs); } };
      try {
        await unlessCancelled(Promise.race([all(), failing]));
        if (late.size && !stop.signal.aborted) {
          await Promise.allSettled(pages.map(tab => tab.close()));
          for (const file of partly?.keys() ?? []) preparedFiles.delete(file);
          partly = null;
          left.push(...late);
          drawWith(crew = engines.length);
          runs.push(...engines.map(engine => drawWindow(engine)));
          await unlessCancelled(Promise.race([all(), failing]));
        }
        clearInterval(growing);
        /* what could not be read straight: drawn now, from a copy the browser plays where it needs one */
        if (refused.length && !stop.signal.aborted) {
          for (const c of refused) { plans.delete(c); composedPlans.delete(c); }
          const layers = composing?.film.layers ?? /** @type {import('./direct.mjs').Layers} */ (footage).layers;
          const late = [...new Set(refused.flatMap((c) => layers.filter((l) => l.file && l.at < c.b / fps && l.end > c.a / fps).map((l) => /** @type {string} */ (l.file))))];
          if (opts.seekable !== false) {
            copies = new Map([...copies, ...await browserCopies(browser, site.url, root, late.filter((file) => !copies.has(file)), { signal: opts.signal, requirePlayable: true, normalizeCameraFields: true, slow: true, fine: !!opts.fine, failed: () => {}, played, commit: windowsCommitAvailable() })]);
          }
          /* shown as it is, as the rest of it (one whose copy can't be made now is drawn lifted in these parts alone) */
          asIs = new Map([...asIs, ...await asIsCopies(late, root, { copies, played, signal: opts.signal, failed: (file, why) => {
            console.error(`openfilm film render: ${shown(file)}: a copy the browser shows as it is ${why ? `was not made (${why})` : 'could not be made'}, so its middle tones are drawn lifted where ffmpeg could not compose it`);
          } }).catch(() => new Map())]);
          left.push(...refused);
          if (deferTab && !pages.length) pages.push(await unlessCancelled(openTab(browser)));
          crew = drawing().length;
          await unlessCancelled(Promise.all(drawing().map((film) => draw(film)())));
        }
      } catch (e) {
        stop.abort();
        // A failed chip encoder may retry this same queue in software. Otherwise release all frames
        // waiting for copies before waiting for the browser workers to exit.
        if (ahead && !gaveUp(e)) await ahead.close();
        /* and the encoders finishing behind them, stopped too: none still writes into the chunks' folder. With the
           browser gone its pages' draws are not waited for (one may never settle), but ffmpeg's are, composing's and
           the encoders', which the abort stops: let go of their files before the folders are cleared (on Windows a
           file still held refuses its removal, which was thrown over the crash), ten seconds at most */
        if (e !== gone && !(process.platform === 'darwin' && e instanceof BrowserMemoryError)) await Promise.allSettled([...runs, ...readers, ...encodes]);
        else await Promise.race([Promise.allSettled([...readers, ...encodes]), new Promise((done) => { setTimeout(done, 10_000).unref(); })]);
        throw e === gone ? e : outOfMemory(e, drawing().length, encoderOf(f.video));
      } finally {
        clearInterval(growing);
        drawingWaits = gate?.close() ?? 0;
        opts.signal?.removeEventListener('abort', quit);
        swapped?.removeEventListener('abort', quit);
      }
    };
    /** The frames with `f`, watched for a pixel that shows through while the page may be opaque. @param {typeof format} f */
    const drawAll = async (f) => {
      if (!clearFormat || clear) return encodeAll(f, false);
      try {
        await encodeAll(f, true);
      } catch (e) {
        if (/** @type {{ code?: unknown }} */ (e)?.code !== 'CLEAR') throw e;
        /* a pixel shows through: every part stopped between two frames, and the frames are drawn again with alpha */
        clear = true;
        heldFrames = 0;
        format = clearFormat;
        encoder = encoderOf(format.video);
        opts.onEncoder?.(encoder);
        await encodeAll(format, false);
      }
    };
    /* drawn on the chip beside its check: kept, it stands; not kept (stopped partway, or found after the last frame),
       drawn again with the processor's master */
    const drawChecked = async () => {
      if (!swap) return drawAll(format);
      const pending = swap;
      try {
        await drawAll(format);
      } catch (e) {
        if (!pending.abort.signal.aborted || opts.signal?.aborted) throw e;
      }
      if ((await unlessCancelled(pending.check)).kept) return;
      swap = null;
      format = pending.format;
      encoder = encoderOf(format.video);
      onChip = false;
      opts.onEncoder?.(encoder);
      await drawAll(format);
    };
    try {
      if (hlg && !main10) throw new UsageError('HLG requires a supported native Main 10 camera composition');
      await drawChecked();
      if (tuning) surfaceMs = performance.now() - surfaceStart;
      if (directGrade && exceeds(format.ceiling)) throw new GradeDeliveryError('grade bitrate ceiling exceeded');
      if (surface && exceeds(format.ceiling)) throw new SurfaceError('AVC bitrate ceiling exceeded');
      if ((cudaComposite || main10) && format.ceiling && exceeds(format.ceiling)) throw new CompositeError('CUDA bitrate ceiling exceeded');
      if (singleNVENC(format) && format.ceiling && exceeds(format.ceiling)) {
        // Re-render the original layers at the bounded rate. The changed
        // settings discard quality checkpoints before the first new frame.
        opts.signal?.throwIfAborted();
        opts.onPhase?.('encoding');
        format = { ...format, video: format.ceiling.video, ceiling: undefined };
        await drawAll(format);
      }
    } catch (e) {
      if (tuning && !opts.signal?.aborted && (e instanceof PacedVideoRequired || e instanceof SurfaceError))
        await tuning.defer();
      /* the chip's encoder gave up partway (a driver, a size it does not take): the frames again without it, and the
         rest of this launch does without it. One held to a quality is first given its bitrate, as it was before it
         could be held, and only gives the frames to the processor's when that fails too */
      if (hlg || e instanceof CompositeError || !chip || !gaveUp(e)) throw e;
      let failure = /** @type {unknown} */ (e);
      const stalled = /** @type {{ code?: string }} */ (e)?.code === 'ENCODER_STALLED';
      if (format.ceiling && chip.format.ceiling && !stalled && !nvencBusy(chip.encoder, e)) {
        unheld(chip.encoder, size);
        format = { ...format, video: chip.format.ceiling.video, ceiling: undefined };
        failure = await drawAll(format).then(() => null, (err) => err);
        if (failure && !gaveUp(failure)) throw failure;
      }
      if (failure) {
        if (!nvencBusy(chip.encoder, failure)) broken(chip.encoder, size);
        else if (process.platform === 'win32' && /^(h264|hevc)_nvenc$/.test(chip.encoder)) {
          const codec = chip.encoder.startsWith('hevc_') ? 'hevc' : 'h264';
          const spare = await alternateWindowsEncoder(codec, await encoders(), size, opts.signal);
          opts.signal?.throwIfAborted();
          if (spare) {
            encoder = spare;
            format = { ...own, ...mp4Delivery(spare, size, fps, 'high') };
            opts.onEncoder?.(encoder);
            failure = await drawAll(format).then(() => null, err => err);
            if (failure && !gaveUp(failure)) throw failure;
          }
        }
      }
      if (failure) {
        onChip = false;
        format = own;
        encoder = encoderOf(own.video);
        if (stalled) process.stderr.write(`openfilm: ${chip.encoder} stopped responding; encoding again with ${encoder}\n`);
        opts.onEncoder?.(encoder);
        await drawAll(format);
      }
    }
    if (process.stderr.isTTY && !opts.onProgress) process.stderr.write('\n');
    for (const p of pages) problems.push(...p.problems);

    waitingOnAudio = true;
    if (audioPhase) opts.onPhase?.(audioPhase);
    let sound = await audio;
    if (sound && format.audio.join('\0') !== audioCodec.join('\0')) sound = await mixSound(format.audio);
    waitingOnAudio = false;
    audioSignal.throwIfAborted();
    const after = [...(hlg ? ['-tag:v','hvc1'] : format.tag), ...(extname(out) === '.mp4' ? ['-movflags', '+faststart'] : [])];
    /* the parts straight into `out`, with the sound: a page's frames are on the disk twice at most while it is written,
       not three times (a long page drawn as PNG for an editing project is gigabytes). A part with nothing to add is
       `out` already, moved into place */
    const parts = chunks.map((c) => store.file(c));
    /* a chip held to a quality gives a film busy in every frame (grain, static) many times the file its bitrate
       makes: past what it may come to (`ceiling`, encoders.mjs chipDelivery), the picture is encoded once more at a
       bitrate as the parts are joined, from the parts as they are. Should that fail, the parts are the film */
    const ceiling = format.ceiling;
    let over = !!ceiling && exceeds(ceiling);
    if (over && rateParts.size === chunks.length) {
      parts.splice(0, parts.length, ...chunks.map(c => rateParts.get(c)));
      over = false;
    }
    const needsJoin = over || parts.length > 1 || sound || after.length;
    if (!needsJoin) opts.onPhase?.('saving');
    const joining = performance.now();
    await saveRender(out, { single: needsJoin ? undefined : parts[0], staged: opts.stagedOutput, signal: opts.signal }, async (file) => {
      /* names, not paths: concat reads them beside the list, and a path can hold a `'` (C:\\Users\\O'Brien) */
      if (parts.length > 1) {
        // Dense cuts can split on fractional seconds. Concat otherwise takes each container's rounded duration.
        const micros = (/** @type {number} */ frame) => Math.round((frame - f0) * 1e6 * rate.den / rate.num);
        const list = parts.flatMap((p, i) => {
          const file = `file '${basename(p)}'`;
          const { a, b } = chunks[i];
          return i === parts.length - 1 ? [file] : [file, `duration ${((micros(b) - micros(a)) / 1e6).toFixed(6)}`];
        });
        writeFileSync(join(work, 'list.txt'), list.join('\n'));
      }
      // FFmpeg resolves concat entries as URLs. A # or ? in an absolute list path
      // cuts off its directory, so open the list from inside the chunk folder.
      const video = parts.length > 1 ? ['-f', 'concat', '-safe', '0', '-i', 'list.txt'] : ['-i', parts[0]];
      const joined = (/** @type {string[]} */ codec) => [...video, ...(sound ? ['-i', sound, '-map', '0:v', '-map', '1:a'] : []), ...codec, ...after, file];
      const how = { signal: opts.signal, ...(parts.length > 1 ? { cwd: work } : {}) };
      let encoded = false;
      if (over) {
        opts.onPhase?.('encoding');
        const rate = joined([...ceiling.video, '-c:a', 'copy']);
        // The completed chunks already have the right geometry and colour. Keep their decoded surfaces
        // on VideoToolbox through the bitrate pass. Require hardware frames and check the packet count
        // before accepting the file. An unavailable device or incomplete encode uses the original pass.
        if (process.platform === 'darwin' && process.arch === 'arm64' && nativeRaster && !alpha
          && hardwareVideoToolbox(format.video) && hardwareVideoToolbox(ceiling.video)
          && encoderOf(ceiling.video) === encoderOf(format.video) && !ceiling.video.includes('-pix_fmt')) {
          try {
            const chip = await hardwareDecoding();
            if (chip[1] === 'videotoolbox') {
              const input = [...chip, '-hwaccel_output_format', 'videotoolbox_vld'];
              const direct = joined(['-pix_fmt', '+videotoolbox_vld', ...ceiling.video, '-c:a', 'copy']);
              await encodeGraph([...input, ...direct], { ...how, timeoutMs: opts.encoderTimeoutMs });
              videoToolboxJoin = await framesIn(file, opts.signal) === total;
            }
          } catch (error) {
            if (opts.signal?.aborted || /no space left on device|not enough space on the disk|\bENOSPC\b/i.test(String(error))) throw error;
          }
        }
        encoded = videoToolboxJoin || await ffmpeg(rate, how).done.then(() => true, e => { if (opts.signal?.aborted) throw e; return false; });
      }
      if (!encoded) {
        opts.onPhase?.('muxing');
        await ffmpeg(joined(['-c', 'copy']), how).done;
      }
    }, async (file) => {
      if (extname(out).toLowerCase() === '.mp4') {
        await checkMp4Delivery(file, { size, rate, count: total, signal: opts.signal, hlg, audio: !!sound });
      }
    });
    if (timing) timing.joinMs = Math.round(performance.now() - joining);
    failed = false;
  } finally {
    acceptingBrowsers = false;
    if (!failed) opts.onPhase?.('finishing');
    audioStop.abort();
    await ahead?.close();
    await audio.catch(() => {});
    if (audioDir) try { rmSync(audioDir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* swept on the next render */ }
    for (const off of unwatch.values()) off();
    /* a render that ended takes its chunks away, and so does one cancelled on purpose (a 4K export's chunks are tens of
       GB, out of sight); one that stopped on its own (an error, a crash, the app quit) keeps those it finished for the next */
    opts.signal?.removeEventListener('abort', discard);
    const discarded = opts.signal?.aborted && (opts.signal.reason !== STUDIO_SHUTDOWN || site.usedExternal());
    const lost = store.close(!failed || Boolean(discarded));
    if (lost) process.stderr.write(`openfilm: some of what this render finished could not be kept for the next one: ${lost}\n`);
    await closeCaptionPages();
    await composing?.close();
    await Promise.allSettled(browsers.map((b) => b.close()));
    if (pool) await Promise.allSettled(tabs.map((p) => p.close()));
    await probe.close();
    /* a render that failed or was cancelled may have left a browser stuck: those are not lent again */
    await pool?.give(lent, { retire: failed });
  }
  const seconds = (Date.now() - started) / 1000;
  /* the film is drawn, so every copy it plays is said to be used: the project's other copies no one used for a month,
     or made from a file changed since, go (seekable.mjs sweepSeek; once a day) */
  await sweepSeek(root);
  // A completed delivery is the unit of comparison. Never add overlapping
  // per-tab clocks, audio waits, failed encodes or partly reused timelines.
  if (tuning && !resized && !drawingWaits && !reused && !opts.signal?.aborted && !site.usedExternal() && !problems.length
      && surfaceLog.surfaceFrames === total && !surfaceLog.surfaceVideoFallbacks
      && (!unpacedSurface || surfaceLog.surfaceVideoFrames === total)) {
    recorded = await tuning.record(surfaceMs);
  } else if (tuning && !opts.signal?.aborted && (resized || drawingWaits || surfaceLog.surfaceVideoFallbacks)) {
    await tuning.defer();
  }
  const layerAlpha = draftLayer && metal ? layerCoverage(chunks, coverageByChunk) : null;
  return {
    out,
    ...(opts.review ? { review: { total, fps, frames: reviewFrames(f0, total, fps, probe.shotStarts) } } : {}),
    encoder: hlg ? 'hevc_nvenc' : surface ? 'h264_webcodecs' : encoder,
    workerLimitUsed: mostDrawn,
    ...(software ? { software } : {}),
    ...(straightFrames ? { straight: straightFrames } : {}),
    ...(composedFrames ? { composed: composedFrames } : {}),
    ...(layerAlpha ? { layerAlpha } : {}),
    ...(heldFrames ? { heldFrames } : {}),
    /* how its browsers drew (their renderer and switches) and what drawing took: an export's log says it */
    gpu: { renderer, switches: drawingOf(browser) },
    ...(main10 || directGrade || timing || clock.seeks || clock.overlayCaptures || d3d11LayerFrames || cudaLayerFrames || cudaReadCandidates || metal || videoToolboxJoin ? { drawing: { ...timing,
      ...(camera ? { compoundCameraCuts: camera.cuts } : {}),
      ...(videoToolboxJoin ? { videoToolboxRateFrames: total } : {}),
      ...(main10 ? { cudaMain10Frames: composedFrames, deliveryTransfer: hlg ? 'hlg' : 'bt709' } : {}),
      ...(surface ? { ...surfaceLog, ...(d3d12 ? { surfaceD3D12: true } : {}) } : {}),
      ...(unpacedSurface ? { unpacedSurface: true } : {}),
      ...(shareSurface ? { surfaceSharedWorkers: workers } : {}),
      ...(tuning ? { surfaceCalibration: { ...tuning.decision, recorded, ms: Math.round(surfaceMs) } } : {}),
      ...(directGrade ? { gradeDevice: directGrade.device, gradeFrames: composedFrames, gradeOverlayFrames } : {}),
      ...(cudaReadCandidates ? { cudaReadCandidates, cudaReadPairs } : {}),
      ...(phonePeak ? { phonePeak, phoneThrottled, alternateProbes, alternateFailures } : {}),
      ...(balancedChunks || drawingWaits ? { balancedChunks, drawingWaits } : {}),
      ...(cudaLayerFrames ? { cudaLayerFrames } : {}),
      ...(cudaResidentFrames ? { cudaResidentFrames } : {}),
      ...(cudaTurnFrames || cudaScaleFrames ? { cudaTurnFrames, cudaScaleFrames } : {}),
      ...(windowsAhead && later.size ? { deferredVideos: later.size } : {}),
      ...(d3d11LayerFrames ? { d3d11LayerFrames } : {}),
      ...(app?.draws ? { appBrowser: browser.version(), pageFrames } : {}),
      ...(clock.pageEvents ? { pageEvents: clock.pageEvents, eventFrames: clock.eventFrames } : {}),
      ...(clock.overlayPrefetches ? { overlayPrefetches: clock.overlayPrefetches } : {}),
      ...(clock.overlayCaptures ? { overlayCaptures: clock.overlayCaptures, overlayCaptureMs: Math.round(clock.overlayCaptureMs) } : {}),
      ...(clock.regionFrames ? { regionFrames: clock.regionFrames, regionPixels: clock.regionPixels, sheets: clock.sheets } : {}),
      ...(clock.seeks ? { seeks: clock.seeks, seekMs: Math.round(clock.seekMs), captures: clock.captures, captureMs: Math.round(clock.captureMs), keysMs: Math.round(clock.keysMs) } : {}),
      ...(cudaComposite ? { cudaCompositeFrames: composedFrames } :
        metal && windowsGPU ? { webgpuFrames: composedFrames, webgpuScaleFrames, webgpuFallbacks: gpuFallbacks } : {}),
      ...(mixed ? { ...(drawingChip ? { composeChip: drawingChip.name, composeFrames: composedFrames, composeFallbacks: gpuFallbacks }
        : { metalFrames: composedFrames, metalFallbacks: gpuFallbacks }), browserFrames } : {}),
    } } : {}),
    // Sidecars follow the frames drawn, including a single range rounded to frames and cut at the film's end.
    ...(selection ? { ranges: selection.spans.map((part) => [part.from, part.to]) }
      : range ? { ranges: [[frameStart, f1 / fps]] } : {}),
    ...(clearFormat ? { clear } : {}),
    ...(opts.dependencies ? { dependencies: [...used.keys()].filter((file) => !file.startsWith(work)),
      dependencySignatures: [...used].filter(([file]) => !file.startsWith(work)),
      cacheable: [probe.film, ...tabs].every((p) => p.externalRequests.size === 0) } : {}),
    lines: [
      `→ ${shown(out)}`,
      `  ${total} frames · ${fmt(duration)} at ${Number(fps.toFixed(3))} fps · ${size.w}×${size.h}${samples > 1 ? ` · ${samples} samples/frame` : ''}${alpha ? ' · alpha' : ''} · ${mostDrawn} worker${mostDrawn > 1 ? 's' : ''} · ${hlg ? 'hevc_nvenc' : surface ? 'h264_webcodecs' : encoder} · ${seconds.toFixed(1)} s`,
      ...(straightFrames ? [`  ${straightFrames} of them read straight from the footage`] : []),
      ...(composedFrames && metal ? [`  ${composedFrames} of them composed by ${cudaComposite ? 'NVDEC + CUDA + NVENC' : windowsGPU ? 'WebGPU' : drawingChip ? `${drawingChip.name} (${drawingChip.backend})` : 'Metal'}`] : []),
      ...(composedFrames && composing ? [`  ${composedFrames} of them composed by ${main10 ? 'NVDEC Main 10 + CUDA + NVENC' : 'ffmpeg'}, the pages over them drawn ${composing.drawnPictures()} time${composing.drawnPictures() === 1 ? '' : 's'}`] : []),
      ...loudnessLines(opts.loudness, loud, opts.silent),
      ...(reused ? [`  ${reused} of ${chunks.length} chunks were drawn by a render that stopped, and used`] : []),
      ...uncopied.map((file) => `✗ copy: ${shown(file)}: could not be made, drawn as it is`),
      ...problems.map((p) => `✗ ${p.kind === 'request' ? 'request' : 'page'}: ${p.message}`),
    ],
  };
}

class EventFilterError extends Error {}

/**
 * What --loudness did, as render's lines: the sound before and after, and whether it landed.
 * @param {number | undefined} lufs @param {{ before: { lufs: number, peak: number }, after: { lufs: number, peak: number } } | null} loud @param {boolean} [silent]
 */
function loudnessLines(lufs, loud, silent) {
  if (lufs == null || silent) return [];
  if (!loud) return [`! --loudness: the film has no sound to bring to ${lufs} LUFS`];
  if (!Number.isFinite(loud.before.lufs)) return [`! --loudness: the film's sound is silent, left as it is`];
  const landed = Math.abs(loud.after.lufs - lufs) <= LOUDNESS_SLACK && loud.after.peak <= TRUE_PEAK;
  return [`♪ sound at ${lufs} LUFS: ${loudnessText(loud.before)} → ${loudnessText(loud.after)}`,
    ...(landed ? [] : [`! the sound did not land on ${lufs} LUFS under ${TRUE_PEAK} dBTP: a stretch may be clipped or far louder than the rest; look at the mix`])];
}

/** The memory a browser drawing a film takes, with its share of the encoding (a 1080p film's page measured 1.1 GB). */
const WORKER_MEMORY = 1.5 * 2 ** 30;

/**
 * What one browser drawing a film of `size` takes with its encoders: WORKER_MEMORY (at 1080p) grown with the pixels
 * as its parts grow (measured on an M5, 2026-11-23): an encoder that looks ahead (x264, x265) holds 0.75 GB at 1080p
 * and 2.85 GB at 4K, the chip's 0.1 and 0.4 GB, and two run at once (one finishes behind the next chunk drawn, see
 * encode); the browser's own, a page in 3D, 2.1 GB at 1080p and 2.6 GB at 4K (fewer of its pages kept open there,
 * timeline.mjs). Taken as at 1080p, a 4K master was drawn by five browsers: their encoders alone held 14 GB, and a
 * 16 GB Mac swapped until a picture took more than 30 s and the render failed.
 * @param {{ w: number, h: number }} size @param {boolean} [lookahead] whether its encoder looks ahead (one in software)
 */
export function workerMemory(size, lookahead = true) {
  return WORKER_MEMORY * (peakWorkerMemory(size, 0, lookahead) / peakWorkerMemory({ w: 1920, h: 1080 }, 0, lookahead));
}
/**
 * What one browser drawing frames as drawn (AS_DRAWN) takes: the browser alone (a 1080p film's page measured 1.1 GB,
 * grown with the pixels as workerMemory's), nothing encoding beside it.
 * @param {{ w: number, h: number }} size
 */
export function drawingMemory(size) {
  const k = Math.max(1, (size.w * size.h) / (1920 * 1080));
  return 1.1 * 2 ** 30 * (1.1 + 0.4 * (k - 1)) / 1.1;
}

/**
 * How many native parts a Mac composes at once. While one opens its footage or is checked, another keeps the chip's
 * decoder, compositor and encoder at work; past 1440p the encoder alone is what they wait for. A part of 1080p holds
 * some 150 MB in its process and one of 4K 300 MB, its decoders' surfaces beside: 512 MB are taken for each, and
 * twice that past 1440p.
 * @param {{ w: number, h: number }} size @param {number} parts @param {{ available: number }} budget
 */
export function nativeTogether(size, parts, { available }) {
  const large = size.w * size.h > 3e6;
  return Math.max(1, Math.min(large ? 2 : 3, parts, Math.floor((available - RESERVE) / ((large ? 1 : 0.5) * 2 ** 30))));
}

/** Allow roughly 512 MiB per UHD decoder for queued frames, references and compositing surfaces.
 * @param {{w: number, h: number}} size */
export const decoderMemory = ({ w, h }) => (w > 0 && h > 0 ? w * h : 1920 * 1080) * 64;

/**
 * What one ffmpeg composing `plan` at `size` holds at most: each video's reader (decoderMemory), each still decoded,
 * the frames between its filters and its encoder's (a 2160×2880 part of one camera held 345 MB on a Mac, 56 bytes a
 * pixel), and each picture of the pages over it, taken whole (10 bytes a pixel: decoded, then laid over).
 * @param {import('./compose.mjs').Plan} plan @param {{ w: number, h: number }} size @param {boolean} [main10]
 */
export function composeMemory(plan, size, main10 = false) {
  let bytes = size.w * size.h * (56 + 10 * plan.pictures.length);
  // Main 10 opens a decoder on first use and closes it at lastFrame (native-grade/composite.h).
  // A piece is contiguous. Keep charging all stills and pictures, and every reader in an FFmpeg graph.
  const decoders = [];
  for (const { layer, first, frames } of plan.pieces) {
    if (layer.kind !== 'video') bytes += layer.own.w * layer.own.h * 8;
    else if (main10) decoders.push({ ...layer.own, at: first, end: first + frames });
    else bytes += decoderMemory(layer.own);
  }
  if (main10) bytes += peakDecoderMemory(decoders);
  return bytes;
}

/** A cut replaces a decoder. Overlapping layers each have their own, even for the same source.
 * @param {{at: number, end: number, w: number, h: number}[]} layers
 * @param {number[][]} [ranges] */
export function peakDecoderMemory(layers, ranges = []) {
  const events = [];
  for (const layer of layers) {
    const bytes = decoderMemory(layer);
    events.push([layer.at, bytes], [layer.end, -bytes]);
  }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let current = 0, peak = 0;
  for (let i = 0; i < events.length; i++) {
    const [at, delta] = events[i];
    current += delta;
    const end = events[i + 1]?.[0] ?? at;
    if (current > peak && end > at && (!ranges.length || ranges.some(([a, b]) => a < end && b > at))) peak = current;
  }
  return peak;
}

/** On Windows reserve the full overlapping encoder estimates from workerMemory, without
 * rescaling their sum to the historical 1.5 GiB baseline. A draft can postprocess the
 * previous layer while a browser draws and encodes the next.
 * @param {{w:number, h:number}} size @param {number} [decoders] @param {boolean} [lookahead] */
export function peakWorkerMemory(size, decoders = 0, lookahead = true) {
  const pixels = Math.max(1, size.w * size.h / (1920 * 1080));
  return drawingMemory(size) + decoders + 2 * (lookahead ? 0.72 : 0.1) * pixels * 2 ** 30;
}
/** Memory left free for the person's own apps. */
const RESERVE = 2 * 2 ** 30;
/** Whether so little memory is left that a render goes on with fewer browsers. @param {{ available: number }} [budget] */
export const memoryShort = (budget = machine()) => budget.available < RESERVE / 2;
/** Whether there is enough again for a render that ran out of it to go on. @param {{ available: number }} [budget] */
export const memoryBack = (budget = machine()) => budget.available >= RESERVE;
/** Frames worth a browser of their own: for fewer, starting one costs more than it saves. */
const FRAMES_PER_WORKER = 60;
/** Default limit for machines without separately reported performance and efficiency cores. */
const MAX_WORKERS = 4;

/**
 * Full-frame caption PNGs take an input slot but do not hold a pool of UHD decoder surfaces.
 * Use two hardware encodes only when the two most expensive graphs fit together. Reserve
 * 512 MiB per 4K Main10 reader plus room for the page, filters and encoder surfaces.
 * @param {number} fallback @param {import('./compose.mjs').Plan[]} plans
 * @param {{ cores: number, available: number }} budget
 */
export function phoneWorkers(fallback, plans, { cores, available }) {
  let peak = 0, next = 0;
  for (const plan of plans) {
    let readers = 0;
    for (const { layer } of plan.pieces) {
      if (layer.kind !== 'video') continue;
      if (!layer.p010Turn || layer.own.w * layer.own.h > 4096 * 2160) return fallback;
      readers++;
    }
    if (readers > peak) { next = peak; peak = readers; }
    else next = Math.max(next, readers);
  }
  if (!peak) return fallback;
  return cores >= 6 && peak <= 4 && available >= ((peak + next) / 2 + 0.75) * 1024 ** 3 ? 2 : 1;
}

/**
 * What a render may use of this machine: its performance cores, any separately reported efficiency cores, and the
 * memory free now. On a Mac `os.freemem()` counts only memory never
 * used, a fraction of what is free: the system's own share of free memory is read instead.
 * @param {number} [commitAvailable] Windows Studio can also see how much memory can still be committed.
 */
export function machine(commitAvailable = windowsCommitAvailable()) {
  const sysctl = (/** @type {string} */ name) => Number(spawnSync('sysctl', ['-n', name], { encoding: 'utf8', timeout: 2000 }).stdout?.trim());
  let cores = Math.max(1, Math.floor(availableParallelism() / 2));
  let efficiencyCores = 0;
  let available = freemem();
  if (process.platform === 'darwin') {
    const performance = sysctl('hw.perflevel0.physicalcpu');
    if (performance > 0) cores = performance;
    if (process.arch === 'arm64') efficiencyCores = sysctl('hw.perflevel1.physicalcpu') || 0;
    const free = sysctl('kern.memorystatus_level');
    if (free > 0 && free <= 100) available = (totalmem() * free) / 100;
  }
  return { cores, efficiencyCores, physical: available, available: Math.min(available, commitAvailable ?? Infinity) };
}

/**
 * How many browsers draw a render. A hybrid Mac with plentiful cores can put more work on its media pipeline,
 * provided every worker fits in the free memory budget (`each` takes, see workerMemory) and has enough frames to draw.
 * @param {{ cores: number, available: number, efficiencyCores?: number }} [budget] @param {number} [frames] @param {number} [each]
 */
export function defaultWorkers({ cores, available, efficiencyCores = 0 } = machine(), frames = Infinity, each = WORKER_MEMORY) {
  const hybrid = cores >= 4 && efficiencyCores >= 4;
  const cpu = hybrid ? Math.min(5, cores + 1) : Math.min(MAX_WORKERS, cores - 1);
  return Math.max(1, Math.min(cpu, Math.floor((available - RESERVE) / each), Math.floor(frames / FRAMES_PER_WORKER)));
}

/**
 * How many more browsers of `each` the memory free now takes, past the `have` already drawing (theirs is taken from
 * what is free already), up to `most`: a host drawing page after page grows its browsers as memory allows.
 * @param {number} have @param {number} most @param {number} each @param {{ available: number }} [budget]
 */
export function moreWorkers(have, most, each, budget = machine()) {
  return Math.max(0, Math.min(most - have, Math.floor((budget.available - RESERVE) / each)));
}

/** What a part drawn opaque (render's `clear`) stops with: a pixel that shows through, or alpha that could not be read. @param {string} where */
const showsThrough = (where) => Object.assign(new Error(`a pixel shows through ${where}`), { code: 'CLEAR' });

/**
 * Each frame's least alpha, read as the frames are drawn: an ffmpeg beside the encoder takes the same pictures (a
 * picture with nothing clear comes from the browser as a PNG with no alpha, read as opaque). It starts at the first
 * picture (no probing: the stream is known), decodes one at a time (threads would hold a dozen back) and says each
 * frame's at once (`direct`: not held for a buffer to fill), so a render stops a few frames after a pixel shows
 * through. `clear` turns true at that pixel; `read` counts the frames read; `ended`, its exit code.
 */
function alphaWatch() {
  const proc = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-probesize', '32', '-analyzeduration', '0', '-threads', '1', '-f', 'image2pipe', '-c:v', 'png', '-i', '-',
    '-vf', 'format=rgba,alphaextract,format=gray,signalstats,metadata=print:key=lavfi.signalstats.YMIN:file=-:direct=1', '-f', 'null', '-'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  proc.stdin.on('error', () => {});
  const watch = { proc, read: 0, clear: false, ended: new Promise((done) => { proc.on('error', () => done(-1)); proc.on('close', (code) => done(code)); }) };
  let rest = '';
  proc.stdout.on('data', (d) => {
    const lines = (rest + d).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      const m = /YMIN=(\d+)/.exec(line);
      if (!m) continue;
      watch.read++;
      if (Number(m[1]) < 255) watch.clear = true;
    }
  });
  return watch;
}

/* a 4:2:0 picture wants even dimensions. A --scale between two pixels (1920 x .667) makes the browser's surface
   1281 wide: the file was written, and every strict H.264 encoder after it said `width not divisible by 2`.
   Crop the odd last column or row on the way in: scaling 1281 to 1280 would resample the whole frame, a crop keeps
   every pixel as drawn. An even size is left alone. */
const EVEN = 'crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0,';

/**
 * Frames [a, b) of one page into one file; sub-frames are averaged by ffmpeg (tmix) and every n-th kept. `drawn` is
 * told once the last frame is in, while the encoder finishes (the page is free for the next part); `failed`, a
 * promise that rejects when the part before it fails, stops this one at its next frame with that error.
 */
async function encode({ film, a, b, file, rateFile, svgWarm }, { fps, rate, samples, shutter, alpha, duration, first = a, ahead = null, format, onFrame, still, opaque, signal, frameHolds = null, holdStill = false, eventPages = false, draftVideo = false, encoderTimeoutMs, sourceFrame = (frame) => frame, drawn = () => {}, failed = null, clock = null }) {
  const blur = samples > 1 ? `tmix=frames=${samples},select='eq(mod(n\\,${samples})\\,${samples - 1})',setpts=N/((${ffmpegRate(rate)})*TB),` : '';
  /* Chromium omits PNG's alpha plane for an entirely opaque frame. Reinitializing on that format change resets
     tmix and select's frame index, losing samples or even every frame of a short transparent export. So the graph is
     kept, and `scale` takes the frames first: it converts a frame whose format is not the one the graph was set up
     with. Since ffmpeg 9.1 every other filter refuses such a frame ("Frame size or format changed without filter
     graph reinitialization"), and the export ended with nothing written. */
  const oneGraph = alpha && samples > 1;
  /* when the encoder last wrote a frame out: a wait for it (a frame taken in, its last frames written out) runs out
     only once it has written none for encoderTimeoutMs (see encoderWait) */
  const alive = { at: Date.now() };
  let written = 0;
  const png = still === 'png' ? { format: 'png' } : { format: 'jpeg', quality: 95 };
  const captureNext = (process.platform === 'win32' || film.captureCanvas) && !process.env.PLAYWRIGHT_LEGACY_SCREENSHOT
    && samples === 1 && !alpha && !opaque && !draftVideo;
  const at = (/** @type {number} */ t) => Math.min(Math.max(0, t), duration - 1e-4);
  /* each seek and capture timed, for the export's log (render's `drawing`) */
  const seek = async (/** @type {number} */ t, /** @type {Parameters<FilmPage['seek']>[1]} */ how) => {
    // A new source may start halfway through a chunk. Do not spend the browser's seek timeout
    // waiting for its copy, or hold the first frame until every later cut in the chunk is ready.
    if (ahead) await ahead.at(t);
    const began = performance.now();
    try { return await pageRead(film.seek(t, how), signal); } finally { if (clock) { clock.seeks++; clock.seekMs += performance.now() - began; } }
  };
  const shot = async (/** @type {Parameters<FilmPage['capture']>[0]} */ how) => {
    const began = performance.now();
    try { return await pageRead(film.capture(how), signal); } finally { if (clock) { clock.captures++; clock.captureMs += performance.now() - began; } }
  };
  /* holdStill: which frames are the picture of the frame before, by the pages' documents at each (compose.mjs
     pictureKeys): every frame read as frame() leaves it (a few milliseconds a frame), then those that look like the
     frame before, with it, read again once painted (a page's own requestAnimationFrame loop run at its moment, a
     frame's wait each); null when they can't tell. A frame is held when its painted number is the frame before's. A
     stretch of such frames is drawn at its last frame and at each of its seconds: the picture of the frame before it
     at each, it stands; else it is drawn frame by frame, and nothing more of this part is held (something moves that
     the documents don't show) */
  /** @type {(number | null)[] | null} */
  let keys = null;
  if (holdStill) {
    const times = [];
    for (let f = a; f < b; f++) times.push(at(sourceFrame(f) / fps));
    const read = async (/** @type {number[]} */ list, /** @type {boolean} */ painted) => {
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let timer;
      const began = performance.now();
      return pageRead(Promise.race([film.page.evaluate(pictureKeys, { times: list, painted }).catch(() => null),
        new Promise((r) => { timer = setTimeout(() => r(null), 60_000); })]), signal).finally(() => {
        clearTimeout(timer);
        if (clock) clock.keysMs += performance.now() - began;
      });
    };
    const first = await read(times, false);
    const alike = [];
    if (first) for (let i = 1; i < first.length; i++) if (first[i] != null && first[i] === first[i - 1]) { if (alike.at(-1) !== i - 1) alike.push(i - 1); alike.push(i); }
    const painted = alike.length ? await read(alike.map((i) => times[i]), true) : null;
    /* a frame not read painted is its own picture (a number no other frame has) */
    if (painted) {
      keys = times.map((_, i) => -1 - i);
      alike.forEach((i, j) => { keys[i] = painted[j]; });
    }
  }
  /* a tab's first two pictures come out a little off the rest (a transparent page's soft edges, by a level or two):
     two are taken and thrown away first, of the two frames before this part (of its first frame for the render's
     first part), so a frame is the same however many browsers share the render. They warm the tab, not the
     picture: each is drawn as a preview (SPEC §2), so a page that takes many samples of its own takes one. Drawn
     whole, the two frames of a path-traced shot before a part took 32 s before 60 frames of a title that took 2.
     They and holdStill's reads are done before the encoder starts, so a tab waiting for an NVENC session
     (acquireNvencSlot) is warmed meanwhile and never holds one while it warms */
  // An adjacent chunk on this same tab just captured both warm-up pictures
  // at their exact times. Never carry this across a gap, a retry or a worker.
  const warm = svgWarm && captureNext && still === 'jpeg' && !frameHolds && !holdStill && !rateFile && !format.copy;
  const consecutive = warm && svgWarm.next === a && film.svgReady;
  if (svgWarm) svgWarm.next = -1;
  let svgFrames = 0;
  for (let before = consecutive ? 0 : 2; before > 0; before--) {
    if (signal?.aborted) throw new Error('cancelled');
    const f = Math.max(first, a - before);
    // Both initial warm-ups sample frame zero. A paused Windows video already shown there
    // may never present again on a duplicate seek. Keep both captures and the real frame's
    // independent, exact seek below, including when the source trim is between frames.
    const warmed = draftVideo && a === first && before === 1 && await film.page.evaluate(() => {
      const seen = window.__filmVideos?.();
      return seen?.shown > 0 && !seen.unshown;
    });
    if (!warmed) await seek(at(sourceFrame(f) / fps), { preview: true });
    await shot(png);
  }
  /* frames as drawn (AS_DRAWN): the browser's PNGs stored as they come, one a frame, nothing decoded or encoded (the
     host finishes them in one pass, its odd column or row cropped there) */
  const pix = (oneGraph ? 'scale,' : '') + EVEN + (oneGraph ? `${alphaCompositeFilter(blur.slice(0, -1))},` : blur) + format.pix;
  // Each Windows browser can have two image pipes alive at a chunk boundary.
  const inputThreads = process.platform === 'win32' ? ['-threads:v', '2'] : [];
  const sparse = eventPages && samples === 1 && still === 'jpeg' && !alpha && !opaque && !format.copy && !frameHolds && !rateFile;
  const time = (/** @type {number} */ f) => at(f / fps);
  const present = async (/** @type {number} */ t) => { await seek(t, { sample: 0, samples: 1 }); };
  const motion = sparse && eventPages === 'css' ? await planMotion(film, a, b, time, present, signal) : null;
  const events = sparse && (eventPages === 'static' || motion?.runs)
    ? await captureEvents(film, a, b, time, present, () => shot(png), signal, motion?.runs)
    : null;
  const tiles = motion?.region ? await captureTiles(film, motion.region, motion.poses, Array.from({ length: b - a }, (_, i) => time(a + i)),
    present, () => shot(png), signal, ms => {
      if (clock) { clock.captures++; clock.captureMs += ms; }
    }) : null;
  const patch = tiles && motion.region;
  const base = tiles ? join(dirname(file), randomUUID() + '.stage.jpg') : '';
  const pixels = events ? `${pix},${eventFilter(events, rate)}` : pix;
  const outputs = patch
    ? ['-framerate', ffmpegRate(rate), '-i', base, '-filter_complex_threads', '2',
      '-filter_complex', patchGraph(patch, motion.width, motion.height, b - a, rate, pix, tiles.layout),
      '-map', '[delivered]', '-r', ffmpegRate(rate), ...format.video, file]
    : format.copy ? [] : deliveryOutputs({ ...format, pix: pixels }, file, rateFile, ['-r', ffmpegRate(rate)]);
  const args = format.copy
    ? ['-f', 'image2pipe', '-framerate', ffmpegRate(rate), '-c:v', 'png', '-i', '-', '-c:v', 'copy', file]
    : ['-f', 'image2pipe', '-framerate', ffmpegRate(rate, samples), '-c:v', still === 'png' ? 'png' : 'mjpeg',
      ...inputThreads, ...(oneGraph ? ['-reinit_filter', '0'] : []), '-i', '-',
      ...outputs];
  const releaseNvenc = await acquireNvencSlot(outputs, signal);
  let enc, watch, wroteBase = false;
  const cleanup = () => { if (wroteBase) try { rmSync(base, { force: true }); } catch { /* work directory cleanup */ } };
  try {
    signal?.throwIfAborted();
    if (tiles) {
      writeFileSync(base, tiles.background, { flag: 'wx' });
      wroteBase = true;
    }
    enc = ffmpeg(args, { input: true, onFrames: (n) => { if (n > written) { written = n; alive.at = Date.now(); } } });
    /* a page drawn opaque: its alpha read beside the encoder, every frame */
    watch = opaque ? alphaWatch() : null;
  } catch (error) {
    if (enc) { kill(enc.proc); await enc.done.catch(() => {}); }
    cleanup();
    releaseNvenc();
    if (tiles && !wroteBase && !signal?.aborted) throw new EventFilterError('page background unavailable', { cause: error });
    throw error;
  }
  /* a cancelled render stops its encoder at once: the frames ffmpeg still holds are thrown away, not encoded (a 4K
     encode takes seconds to drain); the chunk it was writing goes with it (see render's finally) */
  let stopped = false;
  const stop = () => { stopped = true; kill(enc.proc); if (watch) kill(watch.proc); };
  enc.proc.stdin.on('error', () => {});
  /* a watch that ends before the last frame cannot say the page is opaque */
  const unwatched = watch?.ended.then(() => { throw showsThrough('(its alpha could not be read)'); });
  unwatched?.catch(() => {});
  /* an ffmpeg that ends before its last frame (not found, an encoder that fails to start) never drains its input:
     the frame being written fails with ffmpeg's own error instead of waiting for it forever */
  const ended = enc.done.then(() => { throw new Error('ffmpeg ended before the last frame'); });
  ended.catch(() => {});
  signal?.addEventListener('abort', stop, { once: true });
  let previous = null, held = 0;
  const wait = (pending) => encoderWait(pending, { signal, timeoutMs: encoderTimeoutMs, alive });
  /** A frame's picture to the encoder, and to the watch reading its alpha. @param {Buffer} frame */
  const put = async (frame) => {
    await wait(Promise.race([write(enc.proc.stdin, frame), ended, ...(failed ? [failed] : [])]));
    if (watch) await wait(Promise.race([write(watch.proc.stdin, frame), unwatched]));
  };
  /** Frames from f on held as the one before: up to (not including) the frame returned. @param {number} f */
  const heldUntil = (f) => {
    if (!keys || !previous || f <= a) return f;
    let e = f;
    while (e < b && keys[e - a] != null && keys[e - a] === keys[e - a - 1]) e++;
    return e;
  };
  try {
    if (tiles) {
      for (const sheet of tiles.sheets) {
        signal?.throwIfAborted();
        await put(sheet);
      }
    } else if (events) {
      for (const { count, image } of events) {
        signal?.throwIfAborted();
        await put(image);
        held += Math.max(0, count - 2);
      }
    } else for (let f = a; f < b; f++) {
      if (signal?.aborted) {
        stop();
        throw new Error('cancelled');
      }
      if (watch?.clear) {
        stop();
        throw showsThrough(`by ${fmt(sourceFrame(f) / fps)}`);
      }
      const e = heldUntil(f);
      if (e - f >= 2) {
        const checks = [e - 1];
        for (let g = f + Math.max(2, Math.round(fps)) - 1; g < e - 1; g += Math.max(2, Math.round(fps))) checks.push(g);
        let stands = true;
        for (const g of checks) {
          await seek(at(sourceFrame(g) / fps));
          if (!(await shot(png)).equals(previous)) { stands = false; break; }
        }
        if (stands) {
          for (let g = f; g < e; g++) { await put(previous); onFrame(); }
          held += e - f - checks.length;
          f = e - 1;
          continue;
        }
        keys = null;
      }
      for (let k = 0; k < samples; k++) {
        const t = (sourceFrame(f) + (samples > 1 ? (k / samples - 0.5) * shutter : 0)) / fps;
        let frame = previous;
        if (!frame || !frameHolds || frameHolds.has(sourceFrame(f))) {
          /* the page is told which of the frame's pictures this is: one with noise of its own seeds it by the sample,
             so the pictures averaged differ even where they are at one t (`--shutter 0`) */
          await seek(at(t), captureNext ? { sample: k, samples, captureNext, svgOverlay: warm && svgWarm.overlay } : { sample: k, samples });
          frame = await shot(png);
          if (warm) svgFrames = film.svgReady ? svgFrames + 1 : 0;
          previous = frame;
        } else held++;
        await put(frame);
      }
      onFrame();
    }
    enc.proc.stdin.end();
    watch?.proc.stdin.end();
    // A rejected expansion needs this same tab to replay the chunk. Do
    // not advance it or report progress until the encoder confirms length.
    if (warm && svgFrames >= 2 && !film.problems.length && !film.externalRequests.size) svgWarm.next = b;
    if (!events && !patch) drawn();
    /* Keep cancellation and the inactivity deadline active while ffmpeg flushes its last frames too. */
    await wait(enc.done);
    if (events || patch) {
      if (written !== b - a && await framesIn(file, signal) !== b - a) throw new EventFilterError('page event frame count');
      if (clock && events) { clock.pageEvents += events.length; clock.eventFrames += b - a; }
      if (clock && tiles) {
        clock.regionFrames += b - a;
        clock.sheets += tiles.sheets.length;
        clock.regionPixels += tiles.region.width * tiles.region.height * tiles.sheets.length;
      }
      for (let f = a; f < b; f++) onFrame();
      drawn();
    }
    if (watch) {
      const code = await wait(watch.ended);
      if (watch.clear) throw showsThrough('in its last frames');
      if (code !== 0 || watch.read !== (b - a) * samples) throw showsThrough(`(its alpha could not be read: ${watch.read} of ${(b - a) * samples} frames, exit ${code})`);
    }
    return held;
  } catch (error) {
    stop();
    if ((events || patch) && !signal?.aborted && /(?:No such filter|Parsed_(?:fps|tpad|setpts|settb|trim|[hv]stack|split|crop|loop|untile)|Error parsing (?:a )?filter)/i.test(String(error))) {
      throw new EventFilterError('page event expansion unavailable', { cause: error });
    }
    throw error;
  } finally {
    signal?.removeEventListener('abort', stop);
    enc.proc.stdin.destroy();
    watch?.proc.stdin.destroy();
    /* stopped: told once ffmpeg has exited, so the part it was writing can be removed (Windows keeps a file open
       until then, and a kill there takes a moment) */
    if (stopped) await Promise.allSettled([enc.done, watch?.ended]);
    cleanup();
    releaseNvenc();
  }
}

/**
 * Frames [a, b) of one page into one file, as `encode` draws them, from a tab whose pictures the compositor takes where
 * the browser drew them (metal-live.mjs): no picture is made a file on the way, and none waits for the one before it.
 * @param {{ film: FilmPage, a: number, b: number, file: string, rateFile?: string }} part
 * @param {{ fps: number, rate: { fps: number, num: number, den: number }, duration: number, first?: number, ahead?: { at: (t: number) => Promise<void> } | null,
 *   format: Parameters<typeof encodeMetal>[2]['format'], onFrame: () => void, signal?: AbortSignal, singlePart?: boolean, encoderTimeoutMs?: number,
 *   sourceFrame?: (frame: number) => number, clock?: Record<string, number> | null }} how
 * @returns {Promise<{ error?: unknown }>} `error`: what the encoder failed at; the page's own failure is thrown
 */
async function encodePages({ film, a, b, file, rateFile }, { fps, rate, duration, first = a, ahead = null, format, onFrame, signal, singlePart, encoderTimeoutMs,
  sourceFrame = (frame) => frame, clock = null }) {
  const { width, height } = /** @type {any} */ (film.context).unseen.size();
  const at = (/** @type {number} */ f) => Math.min(Math.max(0, sourceFrame(f) / fps), duration - 1e-4);
  const seek = async (/** @type {number} */ f, /** @type {Parameters<typeof film.seek>[1]} */ how) => {
    if (ahead) await ahead.at(at(f));
    const began = performance.now();
    await pageRead(film.seek(at(f), how), signal);
    if (clock) { clock.seeks++; clock.seekMs += performance.now() - began; }
  };
  /** @type {import('./metal-live.mjs').Live} */
  const live = {
    tab: film,
    async draw(to) {
      const picture = async (/** @type {'warm' | 'picture'} */ which) => {
        const began = performance.now();
        await to[which]();
        if (clock) { clock.captures++; clock.captureMs += performance.now() - began; }
      };
      for (let before = 2; before > 0; before--) {
        await seek(Math.max(first, a - before), { preview: true });
        await picture('warm');
      }
      for (let f = a; f < b; f++) {
        await seek(f, { sample: 0, samples: 1 });
        await picture('picture');
      }
    },
  };
  try {
    await encodeMetal({ width, height, movies: [], frames: Array.from({ length: b - a }, () => []), live }, file, {
      rate, format: width % 2 || height % 2 ? { ...format, pix: EVEN + format.pix } : format, rateFile, onFrame, signal, singlePart, timeoutMs: encoderTimeoutMs });
    return {};
  } catch (error) {
    if (live.error || signal?.aborted) throw live.error ?? error;
    return { error };
  }
}
