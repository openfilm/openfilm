// @ts-check
/**
 * Exports: the film as a video (any codec this machine's ffmpeg encodes, any delivery frame), a GIF, its sound (the
 * mix and stems), a poster or scene stills, its subtitles as files, slides, or its timeline for an editing program.
 * One at a time, in the order asked, each cancellable. A video export is `openfilm film render` itself and the sound is the
 * same mix, so what Studio exports is what the agent checked with `look` and `render`.
 *
 * Files go to the exports folder (the Desktop, <OPENFILM_HOME>/exports when that is set, or OPENFILM_EXPORTS), or a
 * folder the person chose, named after the project, never over an earlier one.
 *
 * What an export asks (POST exports, one ask or `{ jobs: [ask…], folder? }`):
 *
 *   { kind: 'video', codec?, frame?, fill?, shortEdge?, fps?, quality?, bitrate?, maxrate?, audio?, clip?, scale?, preset?, sidecar?, loudness?, captions? }
 *       codec    h264 (default) | hevc | vp9 | prores422hq | prores4444 | hevc_alpha | png (a zipped PNG sequence);
 *                vp9, prores4444, hevc_alpha and png keep transparency
 *       frame    native (default), or a ratio W:H from 1:4 to 4:1 (16:9, 9:16, 4:5, 2.39:1…): a delivery frame around
 *                the film, which is fitted with bars (fill: 'contain', default) or fills it and is cropped (fill: 'cover')
 *       shortEdge the picture's short side in pixels (default: the film's own size)
 *       clip     only this clip of film.html (by id), from its start, at the stage's size × `scale` (default 1)
 *       bitrate  the picture's average bits a second (BITRATE_RANGE), instead of a quality: a delivery's rate or
 *                size, for h264, hevc and vp9 (see targetEncoding)
 *       maxrate  with a bitrate, its peaks over a second, bitrate to twice it (default: a fifth over); a file size's
 *                bitrate is asked with its peaks at it, so the file never comes out over
 *       preset   a platform's name, for the file name
 *       sidecar  'srt' | 'vtt': the subtitles as a file beside the video too
 *       captions false: the film's caption tracks left out of the picture (drawn as hidden ones are, not at all), for
 *                a player that draws them over it, as the Community's does (its render made in Publish)
 *       cover    a cover of the film (`covers/<name>`, covers.mjs) drawn as the video's first frame (h264 and hevc)
 *       loudness the sound brought to this many LUFS (-70 to -5), true peaks under -1 dBTP (render --loudness);
 *                none: as mixed
 *   { kind: 'gif', frame?, fill?, width? (long side, default 640), fps? (default 15) }
 *   { kind: 'audio', format?: 'wav' | 'm4a' | 'mp3', mix?: boolean (default true), stems?: boolean, loudness? }
 *       mix: `<name> - mix`; stems: voice, music, sound effects and the footage's own sound, each its own file
 *       (`<name> - voice`…), a sound grouped by where it is (assets/audio/music/…, assets/audio/sfx/…, anything
 *       else is voice) and a video's sound as the footage's (nle.mjs soundStem)
 *   { kind: 'stills', as?: 'files' | 'zip', format?: 'png' | 'jpg', frame?, fill?, shortEdge?, at?: number[] }
 *       one frame from the middle of each picture clip (or at the seconds `at`, each named by the scene it is in), zipped
 *       when there are several unless `as` explicitly asks for separate files or a zip (even for one frame)
 *   { kind: 'poster', format?, frame?, fill?, shortEdge?, at?: number }   one frame (default: the middle)
 *   { kind: 'subtitles', format?: 'srt' (default) | 'vtt' | 'txt' }   the film's subtitle cues as a file (txt: a
 *       plain transcript); refused when the film has none
 *   { kind: 'slides', format?: 'pptx' (default) | 'pdf', frame?, fill?, shortEdge? (default 1080), at?: number[] }
 *       the stills (each scene's middle, or the seconds `at`) bound as a deck (the scene's name in the speaker notes) or a
 *       PDF, one page each
 *   { kind: 'nle', format?: 'xml' (default) | 'fcpxml' | 'otio' | 'jianying' | 'capcut', fps? (snapped to 23.976, 24, 25, 29.97, 30, 50, 59.94 or 60;
 *     default 30), audio?: 'clips' (default) | 'stems', media?: 'copy' (default) | 'link', subtitles?: boolean (default true),
 *     alpha?: 'auto' | 'png' | 'prores' | 'prores4444', footage?: 'source' | 'render' }
 *       By default, keep complete sources, convert incompatible formats and render only the used range of effects
 *       the editor cannot represent. The legacy 'source' and 'render' overrides remain accepted.
 *       a folder an editing program opens (see nle.mjs): `<name>.xml` (xmeml: Premiere Pro, DaVinci Resolve) or `<name>.fcpxml` (Final Cut Pro), each
 *       web page rendered with its alpha to a MOV in media/ (`alpha`, for a draft: `auto`, the default, a page with no
 *       clear pixel in any frame as H.264 and the others as lossless PNG, each picture kept once for as long as it
 *       shows, and footage or a still drawn so with no picture under it on the film's background, opaque; `png`, every
 *       page with its alpha; `prores`, 422 HQ and 4444 the same way. For xml ProRes 4444, the default, or PNG;
 *       for fcpxml ProRes 4444. 剪映 shows a VP9 WebM's alpha black, and lossless H.264 off its colors),
 *       footage, stills and sounds cloned there (`link`:
 *       pointed at where they are), the sound as clips or as mixed stems, `<name>.srt` when there are subtitles.
 *       FCPXML also includes subtitles as editable Basic Title clips above the picture tracks.
 *       `otio`: the same timeline as an OpenTimelineIO project (see otio.mjs) — `<name>.otio`, an open interchange format
 *       Kdenlive imports natively (File › OpenTimelineIO import) and other OTIO tools read; what OTIO carries is the
 *       tracks, cuts, gaps, media links, speed and the project's markers, and `notes.txt` says what stays in
 *       `metadata.openfilm`. Media inside the folder are named relative to the `.otio`, so the folder can move whole.
 *       The project's markers (`.openfilm/markers.json`, markers.mjs) travel in the `.otio`: the film's own as timeline
 *       guides, a clip's on its clip, one whose handle was trimmed away onto the track that holds it.
 *       `jianying`, `capcut`: the same timeline as a 剪映 or CapCut draft (see jianying.mjs), made in the app's drafts folder when this
 *       computer has one (else in the exports folder, to be moved there), its subtitles a text track
 *
 *   { kind: 'project', parts?: ('history' | 'chat' | 'logs')[], as?: 'zip' (default) | 'folder' }
 *       the project itself, to hand on or keep (see projectFiles): its work always, the parts asked besides; a zip
 *       holding the project's folder, or the folder itself, opened as a project like any other
 *
 * Any of them but the project also takes `range: [from, to]` (seconds; not stills, posters, slides or nle) and `label`
 * (how the person's list names it); any of them takes `name` (what the file is called; the project's own when there is
 * none); those with a picture (not one clip alone) take `burnSubtitles: true`, the subtitles drawn into the picture as
 * the editor shows them (captions.mjs: the cues and the person's style). `folder`: an absolute path (or ~/…) to write
 * to instead of the exports folder.
 * Time-based exports also accept `ranges: [[from, to], ...]` (1–100, seconds) to join the selections in their given
 * order, with the picture, sound and subtitles on the joined clock. Choose either `range` or `ranges`.
 */
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, constants as fsConstants, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, rmdir, stat, utimes, writeFile } from 'node:fs/promises';
import { availableParallelism, cpus, homedir, release, setPriority, tmpdir, totalmem } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { FilmPage, launch } from '../lib/host.mjs';
import { startRenderWorker } from './render-process.mjs';
import { alphaCompositeFilter, broken, chipDelivery, chipMaster, encoders, FRAMES_709, hardwareEncoder, holdsQuality, onTheChip, prores709, proresOptions, unheld, withNvencSlot } from 'openfilm/kernel/encoders';
import { audioDirection, checkSound, COMMAND_ROOM, filmSound, filterScriptOption, kill as killProcess, mix, open } from '../lib/shared.mjs';
import { AS_DRAWN, defaultWorkers, drawingMemory, machine, moreWorkers, renderWorkerLimit } from '../lib/render.mjs';
import { keepsChange, momentsOf } from '../lib/keeps-change.mjs';
import { exactRate, ffmpegRate } from '../lib/rate.mjs';
import { isLoudness, LOUDNESS_RANGE, toLoudness } from '../lib/loudness.mjs';
import { selectionClips } from '../lib/render-ranges.mjs';
import { filmVideos } from '../lib/film-videos.mjs';
import { FILM_FILE, clipFade, clipLevels, filmHtml, fittedFade, kindOf, lutsOf, pictureLutsOf, pictureRect, readFilmFile } from '../lib/film-doc.mjs';
import { layerBlocks, rowBadges, trackKind } from './track-layout.mjs';
import { recentFilm, revOf } from './film.mjs';
import { fcpxmlDocument } from './fcpxml.mjs';
import { otioDocument } from './otio.mjs';
import { readMarkers } from '../markers.mjs';
import { markHevcStraightAlpha } from './hevc-alpha.mjs';
import { containMotion, frameSpan, NLE_FPS, nleFps, nleRate, nleShared, ownLook, ownSize, plainFootageCss, planNleTimeline, probeSource, soundStem, xmemlDocument } from './nle.mjs';
import { draftLibrary, draftsRoot, jianyingClipLook, jianyingDraft, jianyingTimelines } from './jianying.mjs';
import { TIMELINES_MAX, movedFilmText, nestedTimelines, timelineOfSrc, timelineOuter } from './timelines.mjs';
import { placeMarkers } from './nle-markers.mjs';
import { captionNeedsRendering, jianyingCaptionFonts } from './jianying-captions.mjs';
import { freeName, isTextClipSrc, jianyingText, sampleTextPage } from './draft-texts.mjs';
import { draftPictureMotion, editorMotion } from './draft-pictures.mjs';
import { slidesPdf, writePptx } from './slides.mjs';
import { subtitlesForExport } from './captions.mjs';
import { coverAsFirstFrame } from './covers.mjs';
import { burned, even, frameBox, frameRatio, stageOf } from '../lib/burn.mjs';
export { frameBox, frameRatio };
import { filmSubtitleCuesInRange, filmSubtitleCuesInRanges, filmSubtitleShown, filmSubtitleSrt, filmSubtitleTranscript, filmSubtitleVtt } from './film-subtitle.mjs';
import { zipFiles } from 'openfilm/kernel/server/zip';
import { cloneFile, eachLimited } from 'openfilm/kernel/server/clone';
import { inProject } from 'openfilm/kernel/server/files';
import { clipFile, filmClosure, folderView } from './closure.mjs';
import { compoundFolder, srcOutOf } from './compound.mjs';
import { mediaReferences, referenceSource } from 'openfilm/kernel/media-links';
import { PROJECT_PARTS, TOOL_DIR } from 'openfilm/kernel/server/projects';
import { filesOf, projectShares } from 'openfilm/kernel/project-folder';
import { exportsRoot } from 'openfilm/kernel/locations';
import { problemsFile, recordProblem, redact } from 'openfilm/problems';
import { compactDraftPng, draftAlpha, draftCache, draftCodec, draftCrop, draftEngineVersion, draftPartPath, draftRgbProfile, draftRleProfile, finishDraftPicture, premultiplyFilter, splitDraftPng } from './draft-media.mjs';
import { staticCaptionFrames } from './draft-captions.mjs';
import { postprocessingLimit, workGate } from './work-gate.mjs';

/** The exports folder: the one chosen in Settings, else the Desktop, where a file just made is found (src/locations.mjs). */
export { exportsRoot };

/**
 * @typedef {'h264' | 'hevc' | 'vp9' | 'prores422hq' | 'prores4444' | 'hevc_alpha' | 'png'} VideoCodec
 * @typedef {'native' | `${number}:${number}`} FrameId
 * @typedef {'standard' | 'high' | 'master'} Quality
 * @typedef {{ frame?: FrameId, fill?: 'contain' | 'cover', burnSubtitles?: boolean }} Framing
 * @typedef {Framing & { kind: 'video', codec?: VideoCodec, shortEdge?: number, scale?: number,
 *   fps?: number, quality?: Quality, bitrate?: number, maxrate?: number, audio?: boolean, clip?: string, preset?: string, sidecar?: 'srt' | 'vtt', hardware?: boolean, loudness?: number,
 *   samples?: number, shutter?: number, cover?: string, captions?: boolean }} VideoAsk
 * @typedef {Framing & { kind: 'gif', width?: number, fps?: number }} GifAsk
 * @typedef {{ kind: 'audio', format?: 'wav' | 'm4a' | 'mp3', mix?: boolean, stems?: boolean, loudness?: number }} AudioAsk
 * @typedef {Framing & { kind: 'stills', as?: 'files' | 'zip', format?: 'png' | 'jpg', shortEdge?: number, at?: number[] }} StillsAsk
 * @typedef {Framing & { kind: 'poster', format?: 'png' | 'jpg', shortEdge?: number, at?: number }} PosterAsk
 * @typedef {{ kind: 'subtitles', format?: 'srt' | 'vtt' | 'txt' }} SubtitlesAsk
 * @typedef {Framing & { kind: 'slides', format?: 'pptx' | 'pdf', shortEdge?: number, at?: number[] }} SlidesAsk
 * @typedef {{ kind: 'nle', format?: 'xml' | 'fcpxml' | 'otio' | 'jianying' | 'capcut', fps?: number, audio?: 'clips' | 'stems', media?: 'copy' | 'link', footage?: 'source' | 'render', alpha?: 'auto' | 'png' | 'prores' | 'prores4444', timelines?: string[] }} NleAsk
 *   `timelines`: the ids of several of the project's timelines (the projects they are opened as), all in one editing
 *   project; else the one exported
 * @typedef {{ root: string, folder: string, name: string, chosen: boolean, text?: string }} NleTimelineAsk
 *   One of a project's timelines in an editing project of several: its folder (the project it is opened as), where that
 *   is in the main one's ('' the main one), what it is called, whether it was asked for (else it is there only as a clip
 *   of one that was), and its film as it was when asked
 * @typedef {{ kind: 'project', parts?: ProjectPart[], as?: 'zip' | 'folder' }} ProjectAsk
 * @typedef {typeof PROJECT_PARTS[number]} ProjectPart
 * @typedef {VideoAsk | GifAsk | AudioAsk | StillsAsk | PosterAsk | SubtitlesAsk | SlidesAsk | NleAsk | ProjectAsk} ExportSpec
 * @typedef {ExportSpec & { range?: [number, number], ranges?: [number, number][], label?: string, name?: string, workers?: number }} ExportAsk
 * @typedef {import('./film-subtitle.mjs').FilmSubtitleCue & { draftLook?: import('./jianying-captions.mjs').CaptionLook }} Cue
 * @typedef {import('./film-subtitle.mjs').FilmSubtitleStyle} SubtitleStyle
 * @typedef {'preparing' | 'audio' | 'loudness' | 'rendering' | 'encoding' | 'retrying' | 'muxing' | 'cover' | 'subtitles' | 'copying' | 'packaging' | 'saving' | 'checking' | 'finishing'} ExportPhase
 * @typedef {'audio' | 'loudness'} AudioPhase
 * @typedef {{ id: string, project: string, name: string, label: string, kind: ExportSpec['kind'], ask: ExportAsk,
 *   status: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled', progress: number, phase: ExportPhase | null,
 *   phaseAt: number | null, phaseProgress: number | null, audioPhase: AudioPhase | null,
 *   framesDone: number, framesTotal: number, rate: number, etaMs: number | null, encoder: string | null,
 *   out?: string, outputs: string[], bytes: number | null, alpha: { any: boolean } | null, error?: string, cancelling?: boolean,
 *   at: number, startedAt: number | null, finishedAt: number | null, draftsRefused?: string, diskFull?: boolean, software?: boolean,
 *   renderWorkers?: number, postWorkers?: number, mediaStats?: Record<string, unknown>[], draftPictures?: Record<string, string> }} ExportJob
 */
/** @typedef {{ gpu?: { renderer: string, switches: string[] }, drawing?: Record<string, number> }} ExportDrawing */

/** The most the exports log (exportLog) keeps: past it, its older half goes. */
const EXPORTS_LOG_MAX = 2 << 20;
/** What of an ask the exports log says: how it was asked, nothing of the film's own. */
const ASKED = ['format', 'codec', 'quality', 'fps', 'alpha', 'footage', 'audio', 'media', 'workers', 'hardware', 'samples', 'shortEdge', 'scale', 'frame', 'bitrate', 'as'];

/**
 * An export's line in the exports log (exports.log beside Studio's other logs, which the diagnostic file in Settings →
 * Developer takes in): how it was asked, how it ended and how long each of its phases took, its frames, browsers and
 * encoder, each page of an editing project's (exportNle's mediaStats: drawn, waited, finished, its codec and size), and
 * the machine it ran on, and how its browsers drew there (`drawn`: their renderer and switches, its seeks' and
 * captures' counts and milliseconds). An export that took an hour says where the hour went. Never throws.
 * @param {ExportJob} job @param {{ phase: string, at: number }[]} phases @param {string} [file] @param {ExportDrawing} [drawn]
 */
export function exportLog(job, phases, file = join(dirname(problemsFile()), 'exports.log'), drawn = undefined) {
  try {
    const end = job.finishedAt ?? Date.now();
    const asked = /** @type {Record<string, unknown>} */ (job.ask);
    let budget = null;
    try { budget = machine(); } catch { /* the machine unread */ }
    const line = {
      t: new Date(end).toISOString(), kind: job.kind, status: job.status, seconds: Math.round((end - (job.startedAt ?? end)) / 100) / 10,
      ask: Object.fromEntries(ASKED.filter((k) => asked[k] != null).map((k) => [k, asked[k]])),
      phases: phases.map((p, i) => ({ phase: p.phase, seconds: Math.round(((phases[i + 1]?.at ?? end) - p.at) / 100) / 10 })),
      frames: job.framesTotal, encoder: job.encoder, bytes: job.bytes, ...(job.renderWorkers != null ? { browsers: job.renderWorkers, postWorkers: job.postWorkers } : {}),
      ...(job.software ? { software: true } : {}), ...(job.error ? { error: redact(job.error).slice(0, 500) } : {}),
      ...(job.mediaStats?.length ? { pages: job.mediaStats } : {}),
      ...(drawn?.gpu ? { gpu: drawn.gpu } : {}), ...(drawn?.drawing ? { drawing: drawn.drawing } : {}),
      machine: { platform: process.platform, arch: process.arch, release: release(), cpu: cpus()[0]?.model ?? null, threads: availableParallelism(),
        ...(budget ? { cores: budget.cores, efficiencyCores: budget.efficiencyCores, freeGB: Math.round(budget.available / 2 ** 27) / 8 } : {}), memoryGB: Math.round(totalmem() / 2 ** 27) / 8 },
    };
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify(line)}\n`);
    if (statSync(file).size > EXPORTS_LOG_MAX) {
      const text = readFileSync(file, 'utf8');
      writeFileSync(file, text.slice(text.indexOf('\n', text.length / 2) + 1));
    }
  } catch { /* a log that can't be written is no export's failure */ }
}

/** Whether an error is the disk being full, in ffmpeg's words or the system's (a Mac, Linux, Windows). @param {unknown} e */
export const diskFull = (e) => /** @type {{ code?: unknown }} */ (e)?.code === 'ENOSPC'
  || /no space left on device|not enough space on the disk|\bENOSPC\b/i.test(e instanceof Error ? e.message : String(e));

export class ExportError extends Error {
  /** @param {string} message @param {number} status @param {string} [code] */
  constructor(message, status = 400, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Choose the timeline once, before queuing. A displayed revision remains exportable while the next preview loads. */
function exportTimeline(/** @type {string} */ root, /** @type {string | undefined} */ rev = undefined) {
  const shown = rev && recentFilm(root, rev);
  if (shown) return shown;
  let text;
  try { text = readFileSync(join(root, FILM_FILE), 'utf8'); }
  catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error; }
  if (rev && (text === undefined || revOf(text) !== rev)) {
    throw new ExportError('This preview version is no longer available. Refresh the preview to choose a version to export.', 409, 'export-preview-expired');
  }
  return text;
}

/**
 * A film.html with its caption tracks hidden, as a render leaves a hidden one out of the picture (timeline.mjs): the
 * picture of a video whose captions a player draws over it (`captions: false`). The file as it is when it has none
 * shown, or cannot be read.
 * @param {string} text
 */
export function captionsLeftOut(text) {
  const { value, doc } = readFilmFile(text);
  if (!doc || !value?.tracks?.some((track) => track.captions && !track.hidden)) return text;
  return filmHtml({ ...value, tracks: value.tracks.map((track) => (track.captions ? { ...track, hidden: true } : track)) }, text);
}

/* ── what this machine can encode ───────────────────────────────────────── */

/** What the export dialog may offer: the encoders behind each choice that depends on this machine's ffmpeg. */
export async function exportCapabilities() {
  const have = await encoders();
  const [h264, hevc, proresChip] = await Promise.all([
    have.has('libx264') || hardwareEncoder('h264', have),
    have.has('libx265') || hardwareEncoder('hevc', have),
    hardwareEncoder('prores', have),
  ]);
  return {
    h264: Boolean(h264),
    hevc: Boolean(hevc),
    /* a bitrate held on the processor (targetEncoding): HEVC's needs libx265 */
    hevcBitrate: have.has('libx265'),
    hevcAlpha: have.has('hevc_videotoolbox'),
    vp9: have.has('libvpx-vp9'),
    prores: have.has('prores_ks') || have.has('prores_videotoolbox'),
    /* ProRes through the Mac's media engine, else ffmpeg's prores_ks: the dialog's size range differs (export-spec.ts) */
    proresChip: Boolean(proresChip),
    mp3: have.has('libmp3lame'),
  };
}

/** The current Auto recommendation, separate from boolean encoder capabilities. */
export const renderDefaults = () => ({ auto: defaultWorkers(machine()), max: 8 });

/** 剪映's or CapCut's drafts folder on this computer, or null. @param {'jianying' | 'capcut'} app */
const defaultDrafts = (app) => draftsRoot(app, { home: homedir(), localAppData: process.env.LOCALAPPDATA, exists: existsSync });
/** Which of 剪映 and CapCut are on this computer (their drafts folders are there): an editing project goes into its drafts. */
export const draftApps = () => ({ jianying: Boolean(defaultDrafts('jianying')), capcut: Boolean(defaultDrafts('capcut')) });

/* ── delivery frames (the same arithmetic as the editor's lib/film-frame.ts) ── */

const MAX_DIM = 4096;


/**
 * A box's size with its short side at `shortEdge` (even, no side over 4096), in the box's exact shape: a 16:9 frame
 * at 1080 is 1920 × 1080, whatever its rounded pixels around a 2:1 film.
 * @param {{ w: number, h: number, ratio?: number }} box @param {number} shortEdge
 */
export function dimsForShortEdge(box, shortEdge) {
  const r = box.ratio ?? box.w / Math.max(1, box.h);
  let w, h;
  if (r >= 1) { h = even(shortEdge); w = even(h * r); } else { w = even(shortEdge); h = even(w / r); }
  if (w > MAX_DIM || h > MAX_DIM) {
    const k = Math.min(MAX_DIM / w, MAX_DIM / h);
    w = even(w * k); h = even(h * k);
  }
  return { w, h };
}

/** A GIF's size: its long side at `width`. @param {{ w: number, h: number, ratio?: number }} box @param {number} width */
function gifDims(box, width) {
  const r = box.ratio ?? box.w / Math.max(1, box.h);
  return r >= 1 ? { w: even(width), h: even(width / r) } : { w: even(width * r), h: even(width) };
}

/**
 * How to draw the film for a picture `out` big in `frame`: the scale to render the film at (sharp at any size: the
 * browser draws it that big), and the ffmpeg filter that makes it exactly `out` (bars or a crop around it).
 * @param {{ w: number, h: number }} stage @param {string} frame @param {'contain' | 'cover'} fill
 * @param {{ w: number, h: number }} out @param {boolean} alpha
 */
export function framing(stage, frame, fill, out, alpha) {
  const box = frameBox(stage, frame, fill);
  const scale = (out.w / box.w) * box.scale;
  const native = frame === 'native' || Math.abs(stage.w / stage.h - out.w / out.h) < 0.01;
  const mix = (/** @type {string} */ vf) => alpha ? alphaCompositeFilter(vf) : vf;
  if (native) return { scale: out.w / stage.w, vf: mix(`scale=${out.w}:${out.h}:flags=lanczos`) };
  const w = Math.round(stage.w * scale), h = Math.round(stage.h * scale);
  if (fill === 'cover') return { scale, vf: mix(`scale=${Math.max(out.w, w)}:${Math.max(out.h, h)}:flags=lanczos,crop=${out.w}:${out.h}`) };
  return {
    scale,
    vf: mix(`scale=${Math.min(out.w, w)}:${Math.min(out.h, h)}:flags=lanczos,pad=${out.w}:${out.h}:(ow-iw)/2:(oh-ih)/2:color=${alpha ? 'black@0' : 'black'}`),
  };
}

/* ── names ──────────────────────────────────────────────────────────────── */

const safeName = (/** @type {string} */ text) => {
  /* no dot or space at the end (Windows drops them, and the file is not found under the name it was made with) */
  const name = text.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '') || 'OpenFilm';
  /* names Windows keeps for devices, whatever follows their first dot */
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(name) ? name.replace(/^[^.]*/, (m) => `${m} film`) : name;
};

/** A name in `dir` that is free: `name.ext`, else `name 2.ext`… */
function freeFile(/** @type {string} */ dir, /** @type {string} */ name, /** @type {string} */ ext) {
  let candidate = join(dir, `${name}${ext}`);
  for (let n = 2; existsSync(candidate); n++) candidate = join(dir, `${name} ${n}${ext}`);
  return candidate;
}

/**
 * Where a file is written until it is whole: beside its name, hidden, and renamed to it once made, so a stop or a crash
 * midway never leaves a file under the export's name that looks made. It names the process writing it (`sweep`).
 * @param {string} out @param {string} id
 */
const partialOf = (out, id) => { const ext = extname(out); return join(dirname(out), `.${basename(out, ext)}.partial-${process.pid}-${id}${ext}`); };

/**
 * A rename that rides out Windows: a file that a virus scanner, the search indexer or an editor watching its folder holds
 * for a moment refuses to move (EPERM, EACCES, EBUSY), and is let go a moment later. Tried again for a few seconds, as
 * tools on Windows do; any other error, or a hold that lasts, is the error.
 * @param {string} from @param {string} to
 */
export async function renameSafely(from, to) {
  for (let i = 1; ; i++) {
    try {
      await rename(from, to);
      return;
    } catch (e) {
      if (i >= 12 || !['EPERM', 'EACCES', 'EBUSY'].includes(/** @type {NodeJS.ErrnoException} */ (e).code ?? '')) throw e;
      await new Promise((r) => setTimeout(r, i * 100));
    }
  }
}

/** Scratch removed if it can be: what something still holds is left behind, never failing an export that is made. @param {string} path */
const tidy = (path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});

/* what an export makes on its way, each named with the process making it: a half-made file or draft beside the made
   ones, a project's export scratch, a render's parts, a seek copy being written (src/seekable.mjs) */
const LEFT = {
  output: /^\..+\.partial-(\d+)-[0-9a-f]+/,
  scratch: /^(?:clip|burn|nle)-(\d+)-[0-9a-f]+$/,
  parts: /^\.parts-(\d+)$/,
  copy: /\.part-(\d+)-[0-9a-f]+\.\w+$/,
};

/** Whether a process is running (one this user may not signal is). @param {number} pid */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM';
  }
}

/**
 * What exports Studio could not finish left in `dir` (it was ended partway: forced to quit, crashed, the computer
 * shut down): each entry `pattern` names whose process (its first group) has ended.
 * @param {string} dir @param {RegExp} pattern
 */
export async function sweep(dir, pattern) {
  const names = await readdir(dir).catch(() => /** @type {string[]} */ ([]));
  await Promise.all(names.map((name) => {
    const pid = Number(pattern.exec(name)?.[1]);
    return pid && pid !== process.pid && !alive(pid) ? tidy(join(dir, name)) : undefined;
  }));
}

const ALPHA_CODECS = new Set(['vp9', 'prores4444', 'hevc_alpha', 'png']);
const CODECS = ['h264', 'hevc', 'vp9', 'prores422hq', 'prores4444', 'hevc_alpha', 'png'];
/** The codecs a bitrate can be asked of (targetEncoding), and the bitrates, in bits a second. */
const TARGET_CODECS = ['h264', 'hevc', 'vp9'];
const BITRATE_RANGE = /** @type {const} */ ([100_000, 200_000_000]);
const CODEC_EXT = /** @type {Record<VideoCodec, string>} */ ({ h264: '.mp4', hevc: '.mp4', vp9: '.webm', prores422hq: '.mov', prores4444: '.mov', hevc_alpha: '.mov', png: '.zip' });
const SOUND_CODECS = /** @type {Record<string, string[]>} */ ({ wav: ['-c:a', 'pcm_s16le'], m4a: ['-c:a', 'aac', '-b:a', '256k'], mp3: ['-c:a', 'libmp3lame', '-b:a', '256k'] });

/**
 * The notes.txt beside an .otio: what an OTIO importer applies, what stays in `metadata.openfilm`, and where the
 * markers went (`placed`, nle-markers.mjs placeMarkers).
 * @param {string} title @param {unknown[]} markers @param {ReturnType<typeof placeMarkers>} placed
 */
function otioNotes(title, markers, placed) {
  return [
    'OpenTimelineIO project (.otio)', '',
    'OpenTimelineIO is an open interchange format: Kdenlive (25.04 or newer) imports it natively (File > OpenTimelineIO import), as do',
    'other NLEs and pipeline tools with the opentimelineio library.',
    'The media are named by paths relative to this folder, so keep everything together; after moving the folder, relink them in your editor.',
    'What an importer applies: the tracks and their order (picture tracks, then sound), the cuts and gaps, each clip pointing at its own',
    'media file, and the markers \u2014 the film\u2019s own as timeline guides (the nearest Kdenlive guide colour to their own), a clip\u2019s',
    'markers on that clip.',
    'A clip at another speed keeps its length and place on the timeline, and says its speed as a LinearTimeWarp; Kdenlive does not',
    'apply time effects yet, so it plays such a clip at normal speed: set its speed there (metadata.openfilm.speed has it too).',
    'What stays in metadata.openfilm, which no OTIO reader applies yet: each clip\u2019s place in the picture (motion scale and centre),',
    'its sound gain and volume keyframes, roles and source rows, the link groups, source timecodes, a track or clip being switched off,',
    'and the stage size and fps \u2014 OTIO carries no render size, so Kdenlive takes the picture size from the first video clip.',
    `Subtitles are the separate ${title}.srt: import it as captions.`,
    'No transitions by design: a transition would fight the handles trimmed around the clips on each side of it.',
    markers.length ? `Markers: ${placed.stack.length} on the timeline, ${placed.clips.length} on clips, ${placed.tracks.length} moved onto their track (their clip\u2019s handle was trimmed away).` : 'Markers: none in this project.',
    placed.dropped ? `${placed.dropped} clip marker(s) were dropped: they name a clip this export does not have, and there is no honest sequence position to invent for them.` : '',
    'Of the editing-project exports, only this .otio carries markers so far.',
    '',
  ].filter(Boolean).join('\n');
}

/** What a file of this ask is called, before its extension. @param {string} project @param {ExportAsk} ask */
function baseName(project, ask) {
  /* a name typed at export time wins over the project's: a named file keeps the suffixes that tell the files of one
     export apart (a platform, alpha, stills) and loses the ones that only describe the project (a size, a range) */
  const named = typeof ask.name === 'string' && ask.name.trim() ? safeName(ask.name) : null;
  const base = named ?? safeName(project);
  const range = named ? '' : ask.range ? ` ${ask.range[0]}-${ask.range[1]}s` : ask.ranges ? ` ${ask.ranges.length} parts` : '';
  switch (ask.kind) {
    case 'video': {
      if (ask.preset) return `${base} · ${safeName(ask.preset)}${range}`;
      const alpha = ALPHA_CODECS.has(ask.codec ?? 'h264');
      if (ask.clip) return `${base} · ${safeName(ask.clip)}${alpha ? ' (alpha)' : ''}`;
      if (alpha) return `${base} (alpha)${range}`;
      if (named) return base;
      const frame = ask.frame && ask.frame !== 'native' ? ` ${ask.frame.replace(':', 'x')}` : '';
      return `${base}${frame}${ask.shortEdge ? ` ${ask.shortEdge}p` : ''}${range}`;
    }
    case 'stills': return `${base} stills`;
    case 'poster': return `${base} poster`;
    case 'nle':
      if (ask.format === 'fcpxml') return `${base} · Final Cut Pro`;
      if (ask.format === 'otio') return `${base} · OpenTimelineIO`;
      return ask.format === 'jianying' || ask.format === 'capcut' ? base : `${base} · Editor XML`;
    default: return `${base}${range}`;
  }
}

/* ── checking what was asked ────────────────────────────────────────────── */

const isNum = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v);
const between = (/** @type {unknown} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => v === undefined || (isNum(v) && /** @type {number} */ (v) >= lo && /** @type {number} */ (v) <= hi);

/** Check what was asked: a kind Studio exports, each field what it takes. Throws an ExportError saying what is wrong. */
function checked(/** @type {ExportAsk} */ ask) {
  const kinds = ['video', 'gif', 'audio', 'stills', 'poster', 'subtitles', 'slides', 'nle', 'project'];
  if (!ask || typeof ask !== 'object' || !kinds.includes(ask.kind)) throw new ExportError(`export one of: ${kinds.join(', ')}`);
  if (ask.range !== undefined && !(Array.isArray(ask.range) && ask.range.length === 2 && isNum(ask.range[0]) && isNum(ask.range[1]) && ask.range[0] >= 0 && ask.range[1] > ask.range[0])) {
    throw new ExportError('a range is [from, to] in seconds, to after from');
  }
  if (ask.ranges !== undefined) {
    if (ask.range !== undefined || !['video', 'gif', 'audio', 'subtitles'].includes(ask.kind) || ('clip' in ask && ask.clip)) throw new ExportError('ranges: choose a whole-film video, GIF, audio or subtitle export without a single range');
    if (!Array.isArray(ask.ranges) || !ask.ranges.length || ask.ranges.length > 100 || !ask.ranges.every((r) => Array.isArray(r) && r.length === 2 && r.every(isNum) && r[0] >= 0 && r[1] > r[0])) throw new ExportError('ranges: 1 to 100 [from, to] pairs in seconds, to after from');
  }
  if (ask.label !== undefined && (typeof ask.label !== 'string' || ask.label.length > 120)) throw new ExportError('label: text, at most 120 characters');
  if (ask.name !== undefined && (typeof ask.name !== 'string' || ask.name.length > 120)) throw new ExportError('name: text, at most 120 characters');
  if (ask.workers !== undefined && (!['video', 'gif', 'nle'].includes(ask.kind) || !Number.isInteger(ask.workers) || !between(ask.workers, 1, 8))) {
    throw new ExportError('workers: 1 to 8 whole browsers, for video, GIF or editing-project exports');
  }
  if ('frame' in ask && ask.frame !== undefined && ask.frame !== 'native' && frameRatio(ask.frame) == null) throw new ExportError('frame: native, or a ratio W:H from 1:4 to 4:1 (16:9, 2.39:1)');
  if ('fill' in ask && ask.fill !== undefined && ask.fill !== 'contain' && ask.fill !== 'cover') throw new ExportError('fill: contain or cover');
  if ('shortEdge' in ask && !between(ask.shortEdge, 64, MAX_DIM)) throw new ExportError(`shortEdge: 64 to ${MAX_DIM} pixels`);
  if ('burnSubtitles' in ask && ask.burnSubtitles !== undefined && typeof ask.burnSubtitles !== 'boolean') throw new ExportError('burnSubtitles: true or false');
  switch (ask.kind) {
    case 'video':
      if (ask.codec !== undefined && !CODECS.includes(ask.codec)) throw new ExportError(`codec: ${CODECS.join(', ')}`);
      if (!between(ask.fps, 1, 120)) throw new ExportError('fps: 1 to 120');
      if (!between(ask.scale, 0.25, 4)) throw new ExportError('scale: 0.25 to 4');
      if (ask.samples !== undefined && (!Number.isInteger(ask.samples) || !between(ask.samples, 1, 64))) throw new ExportError('samples: 1 to 64 whole samples');
      if (!between(ask.shutter, 0, 1)) throw new ExportError('shutter: 0 to 1');
      if (ask.quality !== undefined && !['standard', 'high', 'master'].includes(ask.quality)) throw new ExportError('quality: standard, high or master');
      if (ask.bitrate !== undefined) {
        if (ask.quality !== undefined) throw new ExportError('choose a quality or a bitrate, not both');
        if (!TARGET_CODECS.includes(ask.codec ?? 'h264')) throw new ExportError(`bitrate: for ${TARGET_CODECS.join(', ')}`);
        if (!isNum(ask.bitrate) || !between(ask.bitrate, ...BITRATE_RANGE)) throw new ExportError(`bitrate: ${BITRATE_RANGE[0] / 1e6} to ${BITRATE_RANGE[1] / 1e6} Mb/s, in bits a second`);
      }
      if (ask.maxrate !== undefined && !(ask.bitrate !== undefined && isNum(ask.maxrate) && between(ask.maxrate, ask.bitrate, ask.bitrate * 2))) throw new ExportError('maxrate: with a bitrate, from it to twice it');
      if (ask.hardware !== undefined && typeof ask.hardware !== 'boolean') throw new ExportError('hardware: true or false');
      if (ask.clip !== undefined && (typeof ask.clip !== 'string' || !ask.clip || ask.clip.length > 200)) throw new ExportError(`clip: a clip id of ${FILM_FILE}`);
      if (ask.preset !== undefined && (typeof ask.preset !== 'string' || ask.preset.length > 60)) throw new ExportError('preset: a name, at most 60 characters');
      if (ask.sidecar !== undefined && ask.sidecar !== 'srt' && ask.sidecar !== 'vtt') throw new ExportError('sidecar: srt or vtt');
      if (ask.captions !== undefined && ask.captions !== false && ask.captions !== true) throw new ExportError('captions: true, or false to leave the caption tracks out of the picture');
      if (ask.captions === false && ask.clip !== undefined) throw new ExportError('captions: for the whole film, not a clip');
      if (ask.cover !== undefined && (typeof ask.cover !== 'string' || !/^covers\/[^/]+$/.test(ask.cover))) throw new ExportError('cover: a cover of the film, covers/<name>');
      if (ask.cover !== undefined && !['h264', 'hevc'].includes(ask.codec ?? 'h264')) throw new ExportError('cover: for h264 and hevc');
      if (ask.cover !== undefined && ask.clip !== undefined) throw new ExportError('cover: for the whole film, not a clip');
      if (ask.loudness !== undefined && !isLoudness(ask.loudness)) throw new ExportError(`loudness: ${LOUDNESS_RANGE[0]} to ${LOUDNESS_RANGE[1]} LUFS`);
      break;
    case 'gif':
      if (!between(ask.width, 64, 1920)) throw new ExportError('width: 64 to 1920 pixels');
      if (!between(ask.fps, 1, 50)) throw new ExportError('fps: 1 to 50');
      break;
    case 'audio':
      if (ask.format !== undefined && !(ask.format in SOUND_CODECS)) throw new ExportError('sound as wav, m4a or mp3');
      if (ask.mix === false && !ask.stems) throw new ExportError('choose the mix, the stems, or both');
      if (ask.loudness !== undefined && !isLoudness(ask.loudness)) throw new ExportError(`loudness: ${LOUDNESS_RANGE[0]} to ${LOUDNESS_RANGE[1]} LUFS`);
      break;
    case 'stills':
    case 'poster':
      if (ask.range !== undefined) throw new ExportError('a still is a moment: give `at`, not a range');
      if (ask.kind === 'stills' && ask.as !== undefined && ask.as !== 'files' && ask.as !== 'zip') throw new ExportError('stills as files or zip');
      if (ask.format !== undefined && ask.format !== 'png' && ask.format !== 'jpg') throw new ExportError('format: png or jpg');
      if (ask.kind === 'stills' && ask.at !== undefined && !(Array.isArray(ask.at) && ask.at.length <= 500 && ask.at.every((t) => isNum(t) && t >= 0))) {
        throw new ExportError('at: a list of seconds');
      }
      if (ask.kind === 'poster' && ask.at !== undefined && !(isNum(ask.at) && ask.at >= 0)) throw new ExportError('at: a second of the film');
      break;
    case 'subtitles':
      if (ask.format !== undefined && !['srt', 'vtt', 'txt'].includes(ask.format)) throw new ExportError('format: srt, vtt or txt');
      break;
    case 'slides':
      if (ask.range !== undefined) throw new ExportError('slides are moments: give `at`, not a range');
      if (ask.format !== undefined && ask.format !== 'pptx' && ask.format !== 'pdf') throw new ExportError('format: pptx or pdf');
      if (ask.at !== undefined && !(Array.isArray(ask.at) && ask.at.length <= 200 && ask.at.every((t) => isNum(t) && t >= 0))) throw new ExportError('at: a list of seconds');
      break;
    case 'nle':
      if (ask.range !== undefined) throw new ExportError('an editor gets the whole timeline: no range');
      if (ask.format !== undefined && !['xml', 'fcpxml', 'otio', 'jianying', 'capcut'].includes(ask.format)) throw new ExportError('format: xml, fcpxml, otio, jianying or capcut');
      if (!between(ask.fps, 1, 120)) throw new ExportError(`fps: ${NLE_FPS.join(', ')}`);
      if (ask.audio !== undefined && ask.audio !== 'clips' && ask.audio !== 'stems') throw new ExportError('audio: clips or stems');
      if (ask.media !== undefined && ask.media !== 'copy' && ask.media !== 'link') throw new ExportError('media: copy or link');
      if (ask.footage !== undefined && ask.footage !== 'source' && ask.footage !== 'render') throw new ExportError('footage: source or render');
      if (ask.timelines !== undefined && !(Array.isArray(ask.timelines) && ask.timelines.length >= 2 && ask.timelines.length <= TIMELINES_MAX
        && ask.timelines.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 200) && new Set(ask.timelines).size === ask.timelines.length)) {
        throw new ExportError(`timelines: 2 to ${TIMELINES_MAX} of the project's timelines`);
      }
      if (ask.timelines !== undefined && ask.format === 'otio') throw new ExportError('timelines: an .otio holds one timeline, so each goes out on its own');
      if (ask.alpha !== undefined) {
        const draft = ask.format === 'jianying' || ask.format === 'capcut';
        const can = ask.format === 'fcpxml' ? ['prores4444'] : draft ? ['auto', 'png', 'prores'] : ['prores4444', 'png'];
        if (!can.includes(ask.alpha)) throw new ExportError(`alpha for ${ask.format ?? 'xml'}: ${can.join(', ')}`);
      }
      break;
    case 'project':
      if (ask.range !== undefined) throw new ExportError('a project is exported whole: no range');
      if (ask.parts !== undefined && !(Array.isArray(ask.parts) && ask.parts.every((p) => PROJECT_PARTS.includes(p)))) throw new ExportError(`parts: some of ${PROJECT_PARTS.join(', ')}`);
      if (ask.as !== undefined && ask.as !== 'zip' && ask.as !== 'folder') throw new ExportError('as: zip or folder');
      break;
  }
  return ask;
}

/** Where to write: the folder asked (absolute, or under ~), else the exports folder. */
function folderOf(/** @type {unknown} */ folder) {
  if (folder === undefined || folder === null || folder === '') return exportsRoot();
  if (typeof folder !== 'string') throw new ExportError('folder: a path');
  const path = folder === '~' ? homedir() : folder.startsWith('~/') ? join(homedir(), folder.slice(2)) : folder;
  if (!isAbsolute(path)) throw new ExportError('folder: a full path, like ~/Movies/Exports');
  if (existsSync(path) && !statSync(path).isDirectory()) throw new ExportError('folder: that is a file, not a folder');
  return resolve(path);
}

/* ── the project itself ─────────────────────────────────────────────────── */

/** Never in a project's export, wherever they are: another tool's repository or packages, and the Finder's notes. */
const NOT_THE_PROJECT = new Set(['.git', 'node_modules', '.DS_Store']);

/**
 * The files of the project at `root` its export takes, with their names in it ('/' between folders): its work (every
 * file but those of `.openfilm/` and NOT_THE_PROJECT; a link to a file is followed, so the export has the media itself)
 * with what the plugins share of `.openfilm/` (the subtitles' style, a board), and the parts of `.openfilm/` asked. A link to a folder (a whole footage library, often) is
 * not taken whole: only the files in it the film uses (closure.mjs: a clip's file, its subtitles and transcripts, what
 * a page loads), as files at the same places, so the copy plays. Never the project's id (a copy gets its own) nor its
 * cache. `skip`: a folder not to take (where the export is being written, when it is inside).
 * @param {string} root @param {readonly ProjectPart[]} parts @param {string} [skip]
 * @returns {Promise<{ name: string, file: string, size: number }[]>}
 */
export async function projectFiles(root, parts, skip) {
  /** @type {{ name: string, file: string, size: number }[]} */
  const files = [];
  /** @type {Promise<Map<string, number>> | undefined} */
  let used;
  const walk = async (/** @type {string} */ dir, /** @type {string} */ rel) => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      const path = join(dir, entry.name);
      if (NOT_THE_PROJECT.has(entry.name) || (!rel && entry.name === TOOL_DIR) || path === skip) continue;
      const info = await stat(path).catch(() => null);
      if (info?.isDirectory() && !entry.isSymbolicLink()) await walk(path, name);
      else if (info?.isDirectory()) {
        used ??= filmClosure(folderView(root));
        for (const [file, size] of [...await used].filter(([f]) => f.startsWith(`${name}/`)).sort(([a], [b]) => a.localeCompare(b))) {
          files.push({ name: file, file: join(root, ...file.split('/')), size });
        }
      } else if (info?.isFile()) files.push({ name, file: path, size: info.size });
    }
  };
  await walk(root, '');
  for (const ref of mediaReferences(root)) {
    if (ref.directory) {
      used ??= filmClosure(folderView(root));
      for (const [name, size] of await used) {
        if (!name.startsWith(`${ref.name}/`)) continue;
        const file = referenceSource(root, join(root, name));
        if (file) files.push({ name, file, size });
      }
    } else {
      const file = referenceSource(root, join(root, ref.name));
      if (file) files.push({ name: ref.name, file, size: statSync(file).size });
    }
  }
  /* of Studio's folder, what the plugins share of it (their manifests' `shares`: the film's settings and subtitles' look,
     a board), so the copy is laid out and made as this one */
  files.push(...filesOf(root, projectShares()));
  for (const part of parts) await walk(join(root, TOOL_DIR, part), `${TOOL_DIR}/${part}`);
  return files;
}

/**
 * Check what will actually be copied. An offline link is skipped by the folder walk, but the film still needs
 * its media. The same applies to a sound cut out of a video and media used inside a compound clip.
 * @param {string} root @param {{ name: string, file: string }[]} files
 */
async function checkProjectMedia(root, files) {
  const byName = new Map(files.map(({ name, file }) => [name, file]));
  /* the same name whatever its case and however its accents are written (a disk may keep `é` as one character or as
     two, and opens either) */
  const folded = (/** @type {string} */ name) => name.normalize('NFC').toLowerCase();
  const foldedNames = new Map(files.map(({ name, file }) => [folded(name), file]));
  const missing = new Set();
  const seen = new Set();
  /** @type {string[]} */
  const films = [FILM_FILE];
  for (const film of films) {
    const file = byName.get(film);
    if (!file || seen.has(film)) continue;
    seen.add(film);
    const folder = film === FILM_FILE ? '' : film.slice(0, -FILM_FILE.length - 1);
    const { value } = readFilmFile(await readFile(file, 'utf8'));
    for (const track of value?.tracks ?? []) {
      for (const clip of track.clips ?? []) {
        if (typeof clip.src !== 'string') continue;
        const path = clipFile(folder ? srcOutOf(clip.src, folder) : clip.src);
        if (!path) continue;
        const part = compoundFolder(path);
        const nested = part && path === `${part}/${FILM_FILE}`;
        const kind = kindOf(clip);
        if (!nested && kind !== 'sound' && kind !== 'video') continue;
        /* A case-insensitive volume can open a spelling different from the directory entry. Only accept that
           spelling if it also resolves on the exporting machine, and is going to be copied. */
        const copied = foldedNames.get(folded(path));
        if (!byName.has(path) && copied) {
          const local = inProject(root, path);
          const actual = local && await realpath(local).catch(() => null);
          if (actual && actual === await realpath(copied).catch(() => null)) {
            byName.set(path, copied);
          }
        }
        if (!byName.has(path)) missing.add(path);
        else if (nested) films.push(path);
      }
    }
  }
  if (missing.size) {
    throw new ExportError(`Could not include these timeline files in the project export. Restore or relink them and try again.\n${[...missing].join('\n')}`, 422, 'project-media-missing');
  }
}

/**
 * How big the project at `root` is in its export: its work, and each part of `.openfilm/` it has (null: none), in bytes.
 * @param {string} root @returns {Promise<{ work: number } & Record<ProjectPart, number | null>>}
 */
export async function projectSizes(root) {
  /** @type {{ work: number } & Record<ProjectPart, number | null>} */
  const sizes = { work: 0, history: null, chat: null, logs: null };
  const parts = PROJECT_PARTS.filter((part) => existsSync(join(root, TOOL_DIR, part)));
  for (const part of parts) sizes[part] = 0;
  for (const file of await projectFiles(root, parts)) {
    const part = parts.find((part) => file.name.startsWith(`${TOOL_DIR}/${part}/`));
    if (part) sizes[part] = (sizes[part] ?? 0) + file.size;
    else sizes.work += file.size;
  }
  return sizes;
}

/* ── doing it ───────────────────────────────────────────────────────────── */

/**
 * Below the person's own apps: an export's processes (its renderer, and through it its browsers and encoders, which
 * start below too; its ffmpeg runs) give way to what the person is doing, and take the computer whole when it is
 * idle. Studio started by `openfilm open` runs below already (main.mjs); the desktop app's does not.
 * @param {import('node:child_process').ChildProcess} proc
 */
const below = (proc) => { try { if (proc.pid) setPriority(proc.pid, 10); } catch { /* not allowed here: as it is */ } };

/**
 * ffmpeg, stopped when `signal` aborts. `input`: what it reads from its standard input.
 * @param {string[]} args @param {AbortSignal} signal @param {Buffer} [input]
 */
function run(args, signal, input) {
  if (signal.aborted) return Promise.reject(new Error('cancelled'));
  return new Promise((done, fail) => {
    const proc = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args], { stdio: [input ? 'pipe' : 'ignore', 'ignore', 'pipe'], windowsHide: true });
    below(proc);
    let err = '';
    proc.stderr?.on('data', (d) => { err += d; });
    const kill = () => killProcess(proc);
    signal.addEventListener('abort', kill, { once: true });
    proc.on('error', (e) => { signal.removeEventListener('abort', kill); fail(new Error(`ffmpeg: ${/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT' ? 'not found on the PATH' : e.message}`)); });
    proc.on('close', (code) => {
      signal.removeEventListener('abort', kill);
      if (signal.aborted) fail(new Error('cancelled'));
      else if (code === 0) done(undefined);
      else fail(new Error(`ffmpeg: ${err.trim() || `exit ${code}`}`));
    });
    /* ffmpeg that stops before reading all of it (cancelled, or failing as it starts) closes its end: the write's
       error is not one to throw (Studio would stop with it), its exit says what happened */
    proc.stdin?.on('error', () => {});
    if (input) proc.stdin?.end(input);
  });
}

/** The captured project's edit. @param {string} [timeline] */
function filmDoc(timeline) {
  if (timeline === undefined) throw new ExportError(`one clip is exported from ${FILM_FILE}, and there is none`);
  const { doc, problems } = readFilmFile(timeline);
  if (!doc) throw new ExportError(`${FILM_FILE} has problems: ${problems[0]}`);
  return doc;
}

/**
 * Where a clip's file is: in the project, never out of it (a film from elsewhere can name `../` sources, or bring a
 * link out of its folder, and the export would copy whatever is there). An address (`https:`) is left as it is.
 * @param {string} root @param {string} src
 */
function clipPath(root, src) {
  if (/^[a-z][a-z0-9+.-]+:/i.test(src)) return join(root, src);
  const file = inProject(root, src.replace(/^\/+/, ''));
  if (!file) throw new ExportError(`${src} is not a file inside the project`);
  return file;
}

/**
 * A film of the project's, made elsewhere in it (`dir`, inside its .openfilm): `value`, its sources pointing back at the
 * project's files, written with the project's own head (its styles, fonts), whose addresses point back too.
 * @param {string} root @param {string} dir @param {import('./ops.mjs').FilmValue} value @param {string} [timeline]
 */
async function filmElsewhere(root, dir, value, timeline = '') {
  const up = relative(dir, root).split(sep).join('/');
  const back = (/** @type {string} */ path) => (/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(path) ? path : `${up}/${path}`);
  const urls = (/** @type {string} */ css) => css.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (_, q, /** @type {string} */ path) => `url(${q}${back(path)}${q})`);
  /* the head's addresses: a stylesheet's href, and url() in its styles (and in a clip's own) */
  const head = urls(timeline.replace(/(<link\b[^>]*\bhref\s*=\s*)(["'])([^"']*)\2/gi, (_, a, q, /** @type {string} */ path) => `${a}${q}${back(path)}${q}`));
  const moved = { ...value, tracks: value.tracks.map((t) => ({ ...t,
    ...(t.captions ? { captions: { ...t.captions, src: back(t.captions.src) } } : {}),
    clips: t.clips.map((c) => ({ ...c, src: back(c.src), ...(typeof c.style === 'string' ? { style: urls(c.style) } : {}) })) })) };
  await writeFile(join(dir, FILM_FILE), filmHtml(moved, head));
}

/** The original caption tracks over a transparent clock, preserving their CSS, markup and project-relative fonts.
 * @param {string} root @param {import('../lib/film-doc.mjs').FilmDoc} doc @param {number} duration @param {string} [timeline] */
async function captionFilm(root, doc, duration, timeline) {
  const dir = join(root, '.openfilm', 'cache', 'export', `clip-${process.pid}-${randomBytes(4).toString('hex')}`);
  await mkdir(dir, { recursive: true });
  try {
    const clock = join(dir, 'clock.html');
    await writeFile(clock, `<!doctype html><style>html,body{margin:0;background:transparent}</style><script>window.film={width:${doc.stage.w},height:${doc.stage.h},duration:${duration},frame(){}}</script>`);
    await filmElsewhere(root, dir, { stage: doc.stage, tracks: [
      ...doc.tracks.filter((track) => track.captions && !track.hidden).map((track) => ({ clips: [], captions: track.captions })),
      { clips: [{ id: 'clock', src: '/' + relative(root, clock).split(sep).join('/'), time: [0, duration] }] },
    ] }, timeline);
    return { dir, remove: () => tidy(dir) };
  } catch (error) { await tidy(dir); throw error; }
}

/**
 * The film with one clip only, from its start: a temporary edit inside the project's .openfilm, whose sources point back
 * at the project's own files. `change`: fields of the clip to change (its `time`); `doc`: the edit to take it from
 * (film.html by default). `remove()` when done.
 * @param {string} root @param {string} clipId
 * @param {{ change?: Record<string, unknown>, doc?: import('../lib/film-doc.mjs').FilmDoc, timeline?: string }} [options]
 */
async function clipFilm(root, clipId, { change = {}, timeline, doc = filmDoc(timeline) } = {}) {
  const track = doc.tracks.find((t) => t.clips.some((c) => c.id === clipId));
  const clip = track?.clips.find((c) => c.id === clipId);
  if (!track || !clip) throw new ExportError(`${FILM_FILE} has no clip "${clipId}"`);
  const dir = join(root, '.openfilm', 'cache', 'export', `clip-${process.pid}-${randomBytes(4).toString('hex')}`);
  await mkdir(dir, { recursive: true });
  await filmElsewhere(root, dir, { stage: doc.stage, tracks: [{ clips: [{ ...clip, ...change, at: 0 }], ...(track.muted ? { muted: true } : {}) }] }, timeline);
  return { dir, stage: doc.stage, remove: () => tidy(dir) };
}

/* what moves, fades or fits a clip: the draft's settings and keyframes, which its layer leaves out (layerFilm) */
const MOVES_IT = /^(?:animation|transition|translate|rotate|scale|opacity|object-fit|object-position|object-view-box|--fx-z|--fx-rx|--fx-ry|will-change)(?:-|$)/;

/**
 * What draws a footage clip's layer besides its file and the part of it that shows (draft-pictures.mjs MotionAsk
 * `drawnBy`): its class, its LUTs and the rest of its own look; what moves, fades or fits it left out, as its layer
 * leaves them out. Clips of one file alike in it, and in what the browser computes, can share one layer.
 * @param {import('../lib/film-doc.mjs').FilmClip} row
 */
function layerDrawnBy(row) {
  return JSON.stringify([row.class ?? '', lutsOf(row), ownLook(row.style ?? '').filter(([key]) => !MOVES_IT.test(key)).map((d) => d.join(':')).sort()]);
}

/**
 * A footage clip's layer of its own in a draft (nle.mjs DraftLayer): the part `rect` of its file (in the browser's px of
 * it, `nw` × `nh` in all) as the browser draws it (its vision effects, its grade), on a picture of the layer's size,
 * still and whole: its animation, its fades and its opacity are the draft's keyframes. Its seconds `time` of its file
 * as the film plays them, or at `speed` (1: a layer several clips play, each at its own). `remove()` when done.
 * @param {string} root @param {string} clipId
 * @param {{ rect: { x: number, y: number, w: number, h: number }, w: number, h: number, nw: number, nh: number }} layer
 * @param {number[]} time @param {import('../lib/film-doc.mjs').FilmDoc} doc @param {string} [timeline] @param {number} [speed]
 */
async function layerFilm(root, clipId, layer, time, doc, timeline, speed) {
  const clip = doc.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
  if (!clip) throw new ExportError(`${FILM_FILE} has no clip "${clipId}"`);
  const kx = layer.w / layer.rect.w, ky = layer.h / layer.rect.h;
  const one = { ...clip, at: 0, time, ...(speed ? { speed } : {}), disabled: undefined, overrides: undefined,
    box: { x: -layer.rect.x * kx, y: -layer.rect.y * ky, w: layer.nw * kx, h: layer.nh * ky, r: 0 } };
  /* still and whole, its file stretched over its box: what moves it, fades it or fits it is the draft's. A rule of the
     film's own CSS, after its others and as strong as any (a clip's own style may not say translate, scale or rotate,
     and the host writes it without !important) */
  const ident = String(clip.id).replace(/[^\w-]/g, (ch) => `\\${ch.codePointAt(0)?.toString(16)} `).replace(/^(-?)(\d)/, '$1\\3$2 ');
  const still = ['animation: none', 'translate: none', 'rotate: none', 'scale: none', 'opacity: 1', 'object-fit: fill', 'object-position: 0px 0px',
    'object-view-box: none', '--fx-z: 0px', '--fx-rx: 0deg', '--fx-ry: 0deg'].map((d) => `${d} !important`).join('; ');
  const page = timeline || filmHtml({ stage: doc.stage, tracks: [] });
  const end = page.search(/<\/head\s*>|<body\b|<section\b/i);
  const rule = `<style>#${ident} { ${still} }</style>\n`;
  const dir = join(root, '.openfilm', 'cache', 'export', `layer-${process.pid}-${randomBytes(4).toString('hex')}`);
  await mkdir(dir, { recursive: true });
  try {
    await filmElsewhere(root, dir, { stage: { w: layer.w, h: layer.h }, tracks: [{ clips: [one] }] },
      end < 0 ? page + rule : page.slice(0, end) + rule + page.slice(end));
  } catch (error) { await tidy(dir); throw error; }
  return { dir, remove: () => tidy(dir) };
}

/** A processed video's entire source, retaining its cut's fades inside the source handles.
 * @param {string} root @param {import('./nle.mjs').NlePicture} picture @param {number} native
 * @param {import('../lib/film-doc.mjs').FilmDoc} doc @param {string} [timeline] */
async function sourceClipFilm(root, picture, native, doc, timeline) {
  const clip = doc.tracks.flatMap((t) => t.clips).find((c) => c.id === picture.id);
  if (!clip) throw new ExportError(`no clip "${picture.id}"`);
  const from = picture.from;
  const to = Math.min(native, from + (picture.end - picture.at) * picture.speed);
  const tweaks = clip.overrides?.filter((o) => o.at !== undefined) ?? [];
  const fade = fittedFade(clipFade(clip), picture.end - picture.at);
  const plain = { ...clip, disabled: undefined, speed: 1, overrides: tweaks.length ? tweaks : undefined };
  /* The source is drawn at 1x and the draft plays it at its native speed. Keep CSS motion on the original film's
     clock too, including the handles before and after the cut. */
  const timed = (/** @type {number} */ at) => picture.animationTiming ? { style: [clip.style,
    `animation-duration: ${picture.animationTiming.durations.map((v) => `${v * picture.speed}s`).join(', ')}`,
    `animation-delay: ${picture.animationTiming.delays.map((v) => `${v * picture.speed + from - at}s`).join(', ')}`,
  ].filter(Boolean).join('; ') } : {};
  const clips = [
    ...(from > 0 ? [{ ...plain, ...timed(0), id: `${clip.id}-head`, at: 0, time: [0, from] }] : []),
    { ...plain, ...timed(from), at: from, time: [from, to], ...(fade ? { overrides: [{ fade: fade.map((v) => v * picture.speed) }, ...tweaks] } : {}) },
    ...(to < native ? [{ ...plain, ...timed(to), id: `${clip.id}-tail`, at: to, time: [to, native] }] : []),
  ];
  const dir = join(root, '.openfilm', 'cache', 'export', `source-${process.pid}-${randomBytes(4).toString('hex')}`);
  await mkdir(dir, { recursive: true });
  await filmElsewhere(root, dir, { stage: doc.stage, tracks: [{ clips }] }, timeline);
  return { dir, remove: () => tidy(dir) };
}


/** Where the work before the first frame ends on an export's bar. */
const PREPARED = 0.03;
/** How long frames are drawn before the time left is said. */
const ETA_SETTLE_MS = 12_000;
/** The window the rate of frames is measured over. */
const RATE_WINDOW_MS = 8000;
const H264_CRF = { standard: 23, high: 18, master: 14 };
const X265_CRF = { standard: 28, high: 23, master: 14 };
const VP9_CRF = { standard: 36, high: 30, master: 20 };
/** Bits per pixel per frame by quality, for encoders that take a bitrate (the same scale as the dialog's estimate). */
const BPP = { standard: 0.07, high: 0.11, master: 0.2 };
const BT709 = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
const TO_709 = 'scale=out_color_matrix=bt709:out_range=tv';
/** The browser's frames as YUV in `format` for an encoder: BT.709 limited range (swscale's own default is BT.601), said on the frames. */
const YUV_709 = (/** @type {string} */ format) => `${TO_709},format=${format},${FRAMES_709}`;
/* BT.709 written into the stream once it is encoded, whatever encoder wrote it (never into HEVC with alpha: its alpha
   layer does not survive it) */
const H264_709 = ['-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0'];
const HEVC_709 = ['-bsf:v', 'hevc_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0'];

/**
 * The graphics chip's encoder to try for a codec, or null: H.264 and HEVC, as editors do (several times faster, and
 * the processor stays free for drawing the frames and for the person), and ProRes at any quality (the Mac's ProRes
 * engine is Apple's own encoder). Master goes to the chip only where its master quality was measured (chipMaster:
 * the Mac's, five times x264 slow's speed at its PSNR), and only for a film whose picture the chip keeps (render's
 * `keepsChange`); elsewhere it stays x264 and x265 at their slowest and best.
 * @param {VideoCodec} codec @param {Quality} quality
 */
const chipCodec = (codec, quality) => (codec === 'h264' || codec === 'hevc' ? codec
  : codec === 'prores422hq' || codec === 'prores4444' ? 'prores' : null);

/**
 * How render should encode a codec: its encoder (for the person's list), and the container format render takes,
 * through the graphics chip's encoder when it has one that works (`hw`: hardwareEncoder for chipCodec). `held`: the
 * chip's H.264 or HEVC is held to the quality (holdsQuality), as x264 and x265 are to their CRF: each frame gets what
 * its picture needs, and its file may not pass two and a half times the bitrate (chipDelivery). Else the chip is
 * given the bitrate.
 * @param {VideoCodec} codec @param {Quality} quality @param {{ w: number, h: number }} size @param {number} fps @param {Set<string>} have @param {string | null} [hw] @param {boolean} [held]
 */
function encoding(codec, quality, size, fps, have, hw = null, held = false) {
  const bits = (/** @type {number} */ k) => Math.min(120e6, Math.max(2e6, size.w * size.h * fps * BPP[quality] * k));
  const bitrate = (/** @type {number} */ k) => `${Math.round(bits(k) / 1000)}k`;
  /* a key frame every two seconds */
  const gop = Math.round(fps * 2);
  /* master on a chip whose master quality was not measured (or that holds no quality): the processor's encoder */
  if (quality === 'master' && hw && (codec === 'h264' || codec === 'hevc') && !(held && chipMaster(hw))) hw = null;
  const chip = { gop, ...(held ? { quality } : {}) };
  switch (codec) {
    case 'h264':
      /* with room for screen text: half again the dialog's scale */
      if (hw) return { encoder: hw, format: chipDelivery(hw, bits(1.5), chip, BT709) };
      return { encoder: 'libx264', format: { video: ['-c:v', 'libx264', '-preset', quality === 'master' ? 'slow' : 'medium', '-crf', String(H264_CRF[quality]), ...BT709] } };
    case 'hevc':
      /* master in 10 bits (Main 10), as x265's is */
      if (hw) return { encoder: hw, format: { ...chipDelivery(hw, bits(0.8), chip, BT709), tag: ['-tag:v', 'hvc1', ...HEVC_709], ...(quality === 'master' ? { pix: YUV_709('p010le') } : {}) } };
      if (have.has('libx265')) {
        /* master in 10 bits (Main 10), with finer grain-aware encoding: small changing dither must not become one
           frozen texture. It costs more time and bytes; the smaller delivery qualities keep their settings. */
        return { encoder: 'libx265', format: { video: ['-c:v', 'libx265', '-preset', quality === 'master' ? 'slow' : 'medium', '-crf', String(X265_CRF[quality]), ...(quality === 'master' ? ['-tune', 'grain'] : []), '-x265-params', 'log-level=error', '-tag:v', 'hvc1', ...BT709], tag: ['-tag:v', 'hvc1', ...HEVC_709], ...(quality === 'master' ? { pix: YUV_709('yuv420p10le') } : {}) } };
      }
      if (have.has('hevc_videotoolbox')) return { encoder: 'hevc_videotoolbox', format: { video: ['-c:v', 'hevc_videotoolbox', '-b:v', bitrate(0.8), '-g', String(gop), '-tag:v', 'hvc1', ...BT709], tag: ['-tag:v', 'hvc1', ...HEVC_709] } };
      throw new ExportError('this computer\'s ffmpeg has no HEVC encoder (libx265 or hevc_videotoolbox)');
    case 'vp9':
      return { encoder: 'libvpx-vp9', format: { video: ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(VP9_CRF[quality]), '-row-mt', '1', ...BT709] } };
    case 'prores422hq':
    case 'prores4444': {
      const encoder = hw ?? 'prores_ks';
      return { encoder, format: prores709(encoder, codec === 'prores4444') };
    }
    case 'hevc_alpha':
      if (!have.has('hevc_videotoolbox')) throw new ExportError('HEVC with alpha needs macOS\'s hevc_videotoolbox encoder');
      return { encoder: 'hevc_videotoolbox', format: { video: ['-c:v', 'hevc_videotoolbox', '-alpha_quality', '0.75', '-b:v', bitrate(0.8), '-tag:v', 'hvc1'], pix: `format=bgra,${FRAMES_709}`, tag: ['-tag:v', 'hvc1'] } };
    case 'png':
      return { encoder: 'png', format: { video: ['-c:v', 'png'], pix: 'format=rgba' } };
  }
}

/**
 * How render should encode a codec at a bitrate asked (a delivery's rate, or a file size the dialog turned into one):
 * on the processor, whose encoders hold an average (the chip's may not: the Mac's wrote 8.6 Mb/s on a busy picture
 * asked for 3). Its peaks over a second are held to `peak` (a fifth over unless asked): a stretch that turns busy late
 * in a part otherwise takes what the quiet start left, and peaks of half again came out a tenth over the rate in all.
 * Each of render's parts is an encode held to the rate on its own, so a part is PART_SECONDS at least: shorter ones do
 * not settle (a second's parts came out a sixth over).
 * @param {VideoCodec} codec @param {number} bits a second @param {number | undefined} peak @param {Set<string>} have
 */
function targetEncoding(codec, bits, peak, have) {
  const k = (/** @type {number} */ n) => `${Math.round(n / 1000)}k`;
  const rate = ['-b:v', k(bits), '-maxrate', k(peak ?? bits * 1.2), '-bufsize', k(bits)];
  switch (codec) {
    case 'h264':
      return { encoder: 'libx264', format: { video: ['-c:v', 'libx264', '-preset', 'medium', ...rate, ...BT709] } };
    case 'hevc':
      if (!have.has('libx265')) throw new ExportError('a bitrate for HEVC needs ffmpeg with libx265');
      return { encoder: 'libx265', format: { video: ['-c:v', 'libx265', '-preset', 'medium', ...rate, '-x265-params', 'log-level=error', '-tag:v', 'hvc1', ...BT709], tag: ['-tag:v', 'hvc1', ...HEVC_709] } };
    case 'vp9':
      /* libvpx holds the average alone (in one pass it takes no notice of the peaks), and goes no coarser than its
         last quantizer: a picture of noise asked for a low rate comes out over it */
      return { encoder: 'libvpx-vp9', format: { video: ['-c:v', 'libvpx-vp9', ...rate, '-row-mt', '1', ...BT709] } };
    default:
      throw new ExportError(`bitrate: for ${TARGET_CODECS.join(', ')}`);
  }
}
/** How many of a project's files are copied at once when it is exported as a folder. */
const COPIES_AT_ONCE = 4;
/** The seconds of each part render encodes at a bitrate asked, at least (targetEncoding). */
const PART_SECONDS = 5;

/**
 * Whether a video with an alpha channel lets anything through: a few frames' alpha, sampled. Null when it can't be
 * read here.
 * @param {string} file @param {boolean} vp9
 */
function alphaOf(file, vp9) {
  return new Promise((done) => {
    const proc = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...(vp9 ? ['-c:v', 'libvpx-vp9'] : []), '-i', file,
      '-vf', 'fps=4,alphaextract,scale=48:-2,format=gray', '-frames:v', '12', '-f', 'rawvideo', '-'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    /** @type {Buffer[]} */
    const chunks = [];
    proc.stdout.on('data', (d) => chunks.push(d));
    proc.on('error', () => done(null));
    proc.on('close', (code) => {
      const bytes = Buffer.concat(chunks);
      done(code === 0 && bytes.length ? { any: bytes.some((b) => b < 250) } : null);
    });
  });
}

/** The stems a film's sound is split into, in this order (nle.mjs soundStem says which a sound is in). */
const STEMS = /** @type {import('./nle.mjs').SoundRole[]} */ (['voice', 'music', 'sfx', 'footage']);

/** How many frames a video file has (its packets, counted). 0 when it can't be read. @param {string} file */
function countFrames(file) {
  return new Promise((done) => {
    execFile('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file], { windowsHide: true },
      (error, stdout) => done(error ? 0 : parseInt(String(stdout).trim(), 10) || 0));
  });
}

/** atempo stages for a speed (each takes 0.5 to 2; the pitch is kept). @param {number} speed */
function tempo(speed) {
  const out = [];
  let s = speed;
  while (s > 2) { out.push('atempo=2'); s /= 2; }
  while (s < 0.5) { out.push('atempo=0.5'); s /= 0.5; }
  out.push(`atempo=${Number(s.toFixed(6))}`);
  return out.join(',');
}

/**
 * A source an editor can't read, made into one it can: video → ProRes 422 HQ, or with its alpha the export's alpha
 * codec (PNG, ProRes 4444 or HEVC with alpha); sound → 48 kHz WAV (`segment`: only those source seconds, at that
 * speed, exactly `seconds` long). `video`: the picture's size and rate, which HEVC's bitrate follows.
 * `premultiplied`: a PNG's color multiplied by its alpha, as a 剪映 or CapCut draft's (draft-media.mjs finishDraftPicture).
 * @param {Extract<import('./nle.mjs').NleMediaJob, { kind: 'transcode' }>} make @param {string} out @param {AbortSignal} signal
 * @param {{ w: number, h: number, fps?: number }} [video] @param {boolean} [premultiplied]
 */
async function transcode(make, out, signal, video, premultiplied = false) {
  if (make.to === 'wav') {
    const seg = make.segment;
    /* the part is cut from the source before its speed changes, as the film's mix cuts it (after the -i, -ss and -t
       would count the seconds coming out, slowed or sped); then padded with silence or trimmed to its clip's length,
       so the file ends where its clip does */
    await run([...(seg ? ['-ss', String(seg.from), '-t', String(seg.to - seg.from)] : []), '-vn', '-i', make.from, '-map', '0:a:0',
      ...(seg ? ['-af', `${audioDirection(seg)},${tempo(seg.speed)},apad=whole_dur=${seg.seconds},atrim=0:${seg.seconds}`] : []),
      '-c:a', 'pcm_s16le', '-ar', '48000', out], signal);
    return;
  }
  const alpha = make.to !== 'prores422hq';
  const prores = make.to === 'prores422hq' || make.to === 'prores4444';
  const have = await encoders();
  /* decoded on the graphics chip and, ProRes, written by the Mac's ProRes engine when it can, else by ffmpeg's own encoder */
  const chip = prores ? await hardwareEncoder('prores', have) : null;
  await onTheChip(chip, async (encoder, decoding) => {
    const own = prores ? null : encoding('png', 'master', video ?? { w: 1920, h: 1080 }, video?.fps ?? 30, have).format;
    const { video: codec, pix } = own ? { video: own.video, pix: /** @type {{ pix: string }} */ (/** @type {unknown} */ (own)).pix } : proresOptions(encoder ?? 'prores_ks', alpha);
    const tail = ['-map', '0:v:0', '-map', '0:a?', '-vf', own && premultiplied ? `${pix},${await premultiplyFilter()}` : pix, ...codec, '-c:a', 'pcm_s16le', '-ar', '48000', out];
    /* VP9's alpha is a side channel ffmpeg's own decoder drops: libvpx reads it */
    if (alpha) {
      try { await run(['-c:v', 'libvpx-vp9', '-i', make.from, ...tail], signal); return; } catch (e) { if (signal.aborted) throw e; }
    }
    await run([...decoding, '-i', make.from, ...tail], signal);
  }, signal);
}

const execFileP = promisify(execFile);

/**
 * Another than the first of a file's sounds (film.html's #track=), taken out of it into a file of its own in `dir`,
 * once an export: as it is when it is AAC (an .m4a: no time, no loss), else a 48 kHz WAV. Returns its path.
 * @param {string} path @param {number} stream @param {string} dir @param {AbortSignal} signal
 */
async function soundOfFile(path, stream, dir, signal) {
  const codec = (await execFileP('ffprobe', ['-v', 'error', '-select_streams', `a:${stream - 1}`, '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', path],
    { windowsHide: true, signal }).catch(() => ({ stdout: '' }))).stdout.trim();
  const aac = codec === 'aac';
  const out = join(dir, `${createHash('sha1').update(path).digest('hex').slice(0, 12)}-${stream}.${aac ? 'm4a' : 'wav'}`);
  if (existsSync(out)) return out;
  await mkdir(dir, { recursive: true });
  await run(['-i', path, '-map', `0:a:${stream - 1}`, '-vn', '-sn', '-dn', ...(aac ? ['-c:a', 'copy'] : ['-c:a', 'pcm_s16le', '-ar', '48000']), out], signal);
  return out;
}

/**
 * How a draft's page with alpha is drawn before its pictures are thinned (keepChanges writes them at ffmpeg's own PNG
 * settings): PNG at zlib's fastest with each pixel kept as its difference from the one on its left. The same pixels for
 * an eighth of the processor: ffmpeg's own PNG settings take about 0.4 s of processor time per 1080p frame, more than
 * drawing it.
 */
const QUICK_PNG = { video: ['-c:v', 'png', '-compression_level', '1', '-pred', 'sub'], pix: 'format=rgba' };

/**
 * A PNG video with each picture kept once: a frame that repeats the one before is dropped and the one before lasts
 * until the next (the timestamps say so), so a page that holds still is one picture, not a second's worth. A repeat is
 * found by its bytes: one encoder at one setting writes the same picture the same way. Only identical packets are
 * removed. No PNG is decoded or encoded again; PTS and the last sample retain the original picture clock.
 * QTRLE is treated separately: only its exact seven-byte no-op packet (no rows updated) is removed. Changing delta
 * packets are retained even if their encoded bytes repeat. Keyframes and the first/last samples are retained.
 * `into`: where the pictures kept go, `file` left as it is (the file itself when no picture repeats: `file` says which).
 * @param {string} file @param {AbortSignal} signal @param {string} [codec] @param {string} [into]
 * @returns {Promise<{ frames: number, kept: number, file: string }>}
 */
export async function keepChanges(file, signal, codec = 'png', into = file) {
  const { stdout } = await execFileP('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'framemd5', '-'],
    { maxBuffer: 256 << 20, signal, windowsHide: true });
  const packets = String(stdout).split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').map((s) => s.trim()));
  const sums = packets.map((row) => row.at(-1));
  const dropped = sums.flatMap((sum, i) => (i > 0 && i < sums.length - 1 && (codec === 'png' ? sum === sums[i - 1]
    : codec === 'qtrle' && packets[i][4] === '7' && sum === '6a99a8950931b3962ef9c27dd4206160') ? [i] : []));
  if (!dropped.length) return { frames: sums.length, kept: sums.length, file };
  /* frames kept one after another are one term; the terms are added as a balanced tree, since ffmpeg parses no more
     than 100 in a row */
  /** @type {[number, number][]} */
  const runs = [];
  for (const i of dropped) { const last = runs.at(-1); if (last && last[1] === i - 1) last[1] = i; else runs.push([i, i]); }
  /** @type {(part: [number, number][]) => string} */
  const sum = (part) => (part.length === 1 ? (part[0][0] === part[0][1] ? `eq(n,${part[0][0]})` : `between(n,${part[0][0]},${part[0][1]})`)
    : `(${sum(part.slice(0, part.length >> 1))}+${sum(part.slice(part.length >> 1))})`);
  const part = into === file ? `${file}.part.mov` : into;
  const graph = `noise=amount=0:drop='${sum(runs)}'`;
  /* FFmpeg's option-file syntax keeps even an hours-long expression below Windows' command-line limit. */
  const script = graph.length > COMMAND_ROOM ? `${part}.bsf` : null;
  if (script) await writeFile(script, graph, 'utf8');
  let made = false;
  try {
    await run(['-i', file, '-map', '0:v:0', '-map', '0:a?', '-c', 'copy',
      ...(script ? ['-/bsf:v', script] : ['-bsf:v', graph]), part], signal);
    if (into === file) await renameSafely(part, file);
    made = true;
  } finally {
    if (script) await tidy(script);
    if (into === file || !made) await tidy(part);
  }
  return { frames: sums.length, kept: sums.length - dropped.length, file: into };
}

/**
 * A draft's page finished (exportNle's finishPage): its alpha as read, the box it was cut to, its parts (剪映 11.8.0's
 * RGB profile), its codec and encoder, its pictures kept once, and how long reading and encoding them took.
 * @typedef {{ read: { frames: number, spans: { opaque: boolean, from: number, to: number }[], crop: import('./draft-media.mjs').Crop | null },
 *   crop: import('./draft-media.mjs').Crop | null, parts: import('./draft-media.mjs').DraftPart[] | null, codec: string, encoder?: string,
 *   transparentCodecs: Record<string, unknown>[], keptFrames: number, readSeconds: number, encodeSeconds: number }} FinishedPage
 */

const IMAGE_TYPES = /** @type {Record<string, string>} */ ({ svg: 'image/svg+xml', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', bmp: 'image/bmp' });

/**
 * A picture an editor can't read (SVG, WebP, AVIF, GIF) drawn by Chromium to a PNG of `w` × `h`, transparent where it is.
 * @param {import('playwright-core').Browser} browser @param {string} file @param {number} w @param {number} h @param {string} out
 */
async function rasterize(browser, file, w, h, out) {
  const type = IMAGE_TYPES[file.slice(file.lastIndexOf('.') + 1).toLowerCase()] ?? 'image/png';
  const page = await browser.newPage({ viewport: { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) } });
  try {
    await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}img{display:block;width:${w}px;height:${h}px}</style><img src="data:${type};base64,${(await readFile(file)).toString('base64')}">`);
    /* decoded, then two frames: a picture on screen to capture. Captured before its first frame, a page has none and
       Chromium fails ("Unable to capture screenshot"): a browser just started, on a busy machine, is slow to make it */
    await page.evaluate(async () => {
      await document.images[0]?.decode().catch(() => {});
      await /** @type {Promise<void>} */ (new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    });
    await writeFile(out, await page.screenshot({ type: 'png', omitBackground: true }));
  } finally {
    await page.close();
  }
}

/**
 * Whether a folder takes a new folder: one is made in it and removed. False when it refuses (EPERM, EACCES on
 * Windows when security software or the folder's permissions say no) or is not there.
 * @param {string} dir
 */
export async function writableFolder(dir) {
  try {
    await rmdir(await mkdtemp(join(dir, '.openfilm-')));
    return true;
  } catch {
    return false;
  }
}

/** How long Studio's close waits for a stopped export to clean up after itself (the app waits ten seconds for Studio). */
const STOP_WAIT_MS = 8000;

/**
 * The export queue. `onChange(job)` is told every change of a job (its progress included), for the pages watching.
 * `captions(root)`: a film's subtitle cues and the person's style for them, `tracks` when they are its caption tracks
 * (captions.mjs by default).
 * `drafts(app)`: 剪映's or CapCut's drafts folder, where its draft goes (null: the exports folder); this computer's by default.
 * @param {{ onChange?: (job: ExportJob) => void, captions?: (root: string, options?: { timelineOnly?: boolean, timeline?: string }) => Promise<{ cues: Cue[], style: SubtitleStyle, tracks?: boolean }>,
 *   drafts?: (app: 'jianying' | 'capcut') => string | null }} [options]
 */
export function createExports({ onChange = () => {}, captions = subtitlesForExport, drafts = defaultDrafts } = {}) {
  /** @type {ExportJob[]} */
  const jobs = [];
  /** @type {Map<string, { root: string, folder: string, abort: AbortController, twin?: string, timeline?: string, films?: NleTimelineAsk[] }>} */
  const work = new Map();
  let running = false;
  /* Studio is closing: nothing new starts (stopAll) */
  let closing = false;
  /** settles when no export is running */
  let idle = Promise.resolve();

  /** each export's phases as they came, for its line in the exports log (exportLog) @type {WeakMap<ExportJob, { phase: string, at: number }[]>} */
  const phasesOf = new WeakMap();
  /** how each export's browsers drew and what drawing took, every render of it together, for its line in the exports log @type {WeakMap<ExportJob, ExportDrawing>} */
  const drawnOf = new WeakMap();
  /** A render of `job` done: its browsers' way (the first said) and its drawing's times, added. @param {ExportJob} job @param {{ gpu?: ExportDrawing['gpu'], drawing?: Record<string, number> }} result */
  const noteDrawing = (job, result) => {
    const was = drawnOf.get(job) ?? {};
    /** @type {Record<string, number>} */
    const drawing = { ...was.drawing };
    for (const [k, v] of Object.entries(result?.drawing ?? {})) drawing[k] = (drawing[k] ?? 0) + v;
    drawnOf.set(job, { gpu: was.gpu ?? result?.gpu, ...(Object.keys(drawing).length ? { drawing } : {}) });
  };
  const update = (/** @type {ExportJob} */ job, /** @type {Partial<ExportJob>} */ change) => {
    if (change.phase !== undefined && change.phase !== job.phase) {
      job.phaseAt = change.phase ? Date.now() : null;
      job.phaseProgress = null;
      if (change.phase) phasesOf.set(job, [...(phasesOf.get(job) ?? []), { phase: change.phase, at: Date.now() }]);
    }
    Object.assign(job, change);
    onChange({ ...job, outputs: [...job.outputs] });
  };

  const phase = (/** @type {ExportJob} */ job, /** @type {ExportPhase} */ phase) => {
    if (job.phase !== phase) update(job, { phase, rate: 0, etaMs: null });
  };

  const save = (/** @type {ExportJob} */ job, /** @type {string} */ from, /** @type {string} */ to) => {
    phase(job, 'saving');
    return renameSafely(from, to);
  };

  /** The cues as the person's style shows them (the language picked, or both), and the style. @param {string} root */
  const subtitlesOf = async (root, timelineOnly = false, /** @type {string | undefined} */ timeline = undefined) => {
    const { cues, style } = await captions(root, { timelineOnly, timeline });
    return { cues: filmSubtitleShown(cues, style).filter((c) => c.durMs > 0 && c.text.trim()), style };
  };
  /** The film with its subtitles burned in, or null (burn.mjs). @param {string} root @param {Framing} ask @param {boolean} [transparent] */
  const burnedOf = (root, ask, transparent = false, /** @type {string | undefined} */ timeline = undefined) =>
    burned(root, ask, (root) => captions(root, { timeline }), transparent, timeline);

  /**
   * render's frame count as the job's progress, its rate and what is left: `share` is where the frames end in the whole
   * job (an encode or a zip after them takes the rest), and they begin after the work before the first frame
   * (PREPARED). One bar from the export's start to its end, never going back.
   * @param {ExportJob} job @param {number} share
   */
  const frames = (job, share = 0.96, base = PREPARED) => {
    /* the rate from the first frame drawn on: drawing starts after the first report (a resumed render's first says
       the frames a render that stopped drew), and again after one that counts from fewer (drawn again) */
    let first = 0;
    let from = -1;
    let drawing = false;
    let told = 0;
    /** @type {[number, number][]} the frames done at moments of the last RATE_WINDOW_MS */
    let recent = [];
    return (/** @type {number} */ done, /** @type {number} */ total) => {
      const now = Date.now();
      if (from < 0 || done < from) { from = done; first = now; drawing = false; recent = []; }
      else if (!drawing && done > from) { from = done; first = now; drawing = true; }
      const drawingFrames = done < total;
      /* the rate of the last few seconds, not since the start: a slow start (encoders and footage starting, a check
         beside the first frames) would hold the time left high long after the frames come quicker */
      recent.push([now, done]);
      while (recent.length > 2 && now - recent[1][0] > RATE_WINDOW_MS) recent.shift();
      const [since, then] = recent[0][0] < first ? [first, from] : recent[0];
      const rate = drawingFrames && done > then ? (done - then) / Math.max(0.001, (now - since) / 1000) : 0;
      if (now - told < 200 && done < total) return;
      told = now;
      update(job, {
        phase: drawingFrames ? 'rendering' : 'encoding',
        phaseProgress: drawingFrames ? done / total : null,
        framesDone: done, framesTotal: total, rate,
        /* what is left once the rate has had a few seconds to settle (the first frames come slower: a part's first
           frames wait for its encoder and its footage to start), so the time said does not run down from twice it */
        etaMs: rate > 0 && now - first >= ETA_SETTLE_MS ? Math.round(((total - done) / rate) * 1000) : null,
        progress: Math.floor((base + (done / total) * (share - base)) * 1000) / 1000,
      });
    };
  };

  /** Render the film (or `target`) to `out`, with progress. @param {ExportJob} job @param {string} target @param {string} out @param {Record<string, unknown>} opts @param {AbortSignal} signal */
  const renderTo = (job, target, out, opts, signal, share = 0.96) => {
    const range = job.ask.range ? [`${num(job.ask.range[0])}-${num(job.ask.range[1])}`] : [];
    return render([target, ...range], { ...opts, ...(job.ask.workers != null ? { workers: renderWorkerLimit(job.ask.workers) } : {}), ...(job.ask.ranges ? { ranges: job.ask.ranges } : {}), out, signal, onProgress: frames(job, share),
      /* the work before the first frame (opening the film, looking at how to make it): the start of the bar */
      onPrepare: (/** @type {number} */ k) => { if (!job.framesDone) update(job, { phase: 'preparing', phaseProgress: k, progress: Math.max(job.progress, Math.floor(PREPARED * k * 1000) / 1000) }); },
      onEncoder: (/** @type {string} */ encoder) => update(job, { encoder, rate: 0, etaMs: null }),
      onPhase: (/** @type {ExportPhase} */ step) => phase(job, step),
      onAudioPhase: (/** @type {AudioPhase | null} */ audioPhase) => update(job, { audioPhase }),
      /* drawn without a graphics chip: said on the export while it runs, slowly */
      onSoftware: () => update(job, { software: true }) })
      .then((/** @type {any} */ result) => { noteDrawing(job, result); return result; });
  };

  /** @param {ExportJob} job @param {string} root @param {string} dir @param {AbortSignal} signal @param {string} [timeline] */
  async function exportVideo(job, root, dir, signal, timeline) {
    const ask = /** @type {VideoAsk & { range?: [number, number], ranges?: [number, number][] }} */ (job.ask);
    const codec = ask.codec ?? 'h264';
    const alpha = ALPHA_CODECS.has(codec);
    const clip = ask.clip ? await clipFilm(root, ask.clip, { timeline }) : null;
    const burn = clip ? null : await burnedOf(root, ask, alpha, timeline);
    const scratch = codec === 'png' || codec === 'hevc_alpha' ? await mkdtemp(join(tmpdir(), 'openfilm-export-')) : null;
    try {
      const stage = clip?.stage ?? await stageOf(root, timeline);
      let size, place;
      if (burn) {
        /* the frame is the page: drawn at the size asked, nothing around it */
        size = dimsForShortEdge(burn.box, ask.shortEdge ?? Math.min(burn.box.w, burn.box.h));
        place = { scale: size.w / burn.box.w, vf: `scale=${size.w}:${size.h}:flags=lanczos` };
      } else if (clip) {
        const k = ask.scale ?? 1;
        size = { w: even(stage.w * k), h: even(stage.h * k) };
        place = { scale: k, vf: `scale=${size.w}:${size.h}:flags=lanczos` };
      } else {
        const box = frameBox(stage, ask.frame ?? 'native', ask.fill ?? 'contain');
        size = dimsForShortEdge(box, ask.shortEdge ?? Math.min(box.w, box.h));
        place = framing(stage, ask.frame ?? 'native', ask.fill ?? 'contain', size, alpha);
      }
      /* no fps asked: render's own (30) */
      const fps = ask.fps;
      const quality = ask.quality ?? 'high';
      const have = await encoders();
      /* a bitrate asked is held on the processor (targetEncoding) */
      const chipFor = ask.bitrate ? null : chipCodec(codec, quality);
      const found = ask.hardware !== false && chipFor ? await hardwareEncoder(chipFor, have) : null;
      let held = found ? await holdsQuality(found) : false;
      /* master only on a chip whose master quality was measured, held to it (encoding's rule, here too: a master on
         the processor never falls back to a chip) */
      const hw = found && (quality !== 'master' || (held && chipMaster(found))) ? found : null;
      /** @param {string | null} chip */
      const how = (chip) => {
        const { encoder, format } = ask.bitrate ? targetEncoding(codec, ask.bitrate, ask.maxrate, have) : encoding(codec, quality, size, fps ?? 30, have, chip, held);
        const pixOf = (/** @type {Record<string, unknown> & { pix?: string }} */ f) => `${place.vf},${f.pix ?? (codec === 'h264' || codec === 'hevc' ? YUV_709('yuv420p') : codec === 'vp9' ? YUV_709('yuva420p') : 'format=yuva444p10le')}`;
        /* master on the chip: x264's or x265's master beside it, for a film whose picture the chip would not keep (a
           grain or a dither changing by a level from frame to frame, which the chip's encoder holds still: render's
           `keepsChange` tells, and encodes with this one instead) */
        const cpu = !ask.bitrate && quality === 'master' && chip && encoder === chip ? encoding(codec, quality, size, fps ?? 30, have, null, false) : null;
        /* master: frames taken as PNG and footage read from copies near the file (`fine`), so nothing on the way bands */
        return { encoder, opts: { fps, samples: ask.samples, shutter: ask.shutter, scale: place.scale, alpha, silent: ask.audio === false || codec === 'png', ...(ask.loudness != null ? { loudness: ask.loudness } : {}), format: { ...format, pix: pixOf(format) },
          ...(cpu ? { keepsChange: { ...cpu.format, pix: pixOf(cpu.format) } } : {}),
          ...(quality === 'master' ? { fine: true } : {}), ...(ask.bitrate ? { partSeconds: PART_SECONDS } : {}), ...(clip || burn ? { root } : {}), ...(clip ? {} : { timeline }) } };
      };
      let { encoder, opts } = how(hw);
      update(job, { encoder });
      const target = clip ? clip.dir : burn ? burn.dir : root;
      const out = freeFile(dir, baseName(job.name, ask), CODEC_EXT[codec]);
      if (codec !== 'png') {
        const part = partialOf(out, job.id);
        /** @type {[number, number][] | null} The ranges actually drawn, at the output's rate and within the film. */
        let selectedRanges = null;
        update(job, { out: part, outputs: [part] });
        try {
          if (codec === 'hevc_alpha') {
            /* HEVC with alpha is encoded once, straight into its file: ffmpeg copying it (as render does, joining its
               parts and adding the sound) drops its alpha layer's parameter sets, and no Apple app opens it then. Drawn
               first as a quick PNG with its sound (the same frames, as many browsers as any render), then encoded */
            const frames = join(/** @type {string} */ (scratch), 'frames.mov');
            const rendered = await renderTo(job, target, frames, { ...opts, format: { ...QUICK_PNG, pix: `${place.vf},format=rgba` } }, signal, 0.85);
            selectedRanges = rendered.ranges ?? null;
            update(job, { phase: 'encoding', progress: 0.86, rate: 0, etaMs: null });
            const { format } = encoding(codec, quality, size, fps ?? 30, have);
            await run(['-i', frames, '-map', '0:v:0', '-map', '0:a?', '-vf', /** @type {{ pix: string }} */ (format).pix, ...format.video, '-c:a', 'copy', part], signal);
            await markHevcStraightAlpha(part);
          } else {
            /* named by the file it makes, not the partial one: an export the app quit or crashed in is resumed by the next
               (render-resume.mjs); one cancelled here leaves nothing */
            const rendered = await renderTo(job, target, part, { ...opts, resumeAs: out }, signal);
            selectedRanges = rendered.ranges ?? null;
          }
        } catch (e) {
          /* the graphics chip's encoder gave up partway (a driver, a size it does not take, sessions or memory it ran out
             of): the rest of this launch encodes without it, starting with this export again. One held to a quality is
             first given its bitrate, as it was before it could be held */
          const gaveUp = (/** @type {unknown} */ err) => !signal.aborted && /^ffmpeg[: ]/.test(err instanceof Error ? err.message : '');
          if (!hw || !gaveUp(e)) throw e;
          const again = async (/** @type {string | null} */ chip) => {
            ({ encoder, opts } = how(chip));
            update(job, { phase: 'retrying', encoder, framesDone: 0, progress: 0, rate: 0, etaMs: null });
            const rendered = await renderTo(job, target, part, { ...opts, resumeAs: out }, signal);
            selectedRanges = rendered.ranges ?? null;
          };
          let failure = /** @type {unknown} */ (e);
          if (held && /** @type {{ code?: string }} */ (e)?.code !== 'ENCODER_STALLED') {
            unheld(hw);
            held = false;
            failure = await again(hw).then(() => null, (err) => err);
            if (failure && !gaveUp(failure)) throw failure;
          }
          if (failure) {
            broken(hw);
            await again(null);
          }
        }
        /* the film's cover as its first frame (covers.mjs), before the file is the export's */
        if (ask.cover) {
          phase(job, 'cover');
          await coverAsFirstFrame(root, ask.cover, part, size, codec === 'hevc' ? 'hevc' : 'h264');
        }
        await save(job, part, out);
        update(job, { out, outputs: [out] });
        if (alpha) {
          phase(job, 'checking');
          update(job, { alpha: await alphaOf(out, codec === 'vp9') });
        }
        /* the subtitles as a file beside it, timed to the part exported */
        if (ask.sidecar) {
          phase(job, 'subtitles');
          const { cues } = await subtitlesOf(root, false, timeline);
          const selected = selectedRanges?.map(([from, to]) => /** @type {[number, number]} */ ([from * 1000, to * 1000]));
          const part = selected ? filmSubtitleCuesInRanges(cues, selected) : ask.range ? filmSubtitleCuesInRange(cues, ask.range[0] * 1000, ask.range[1] * 1000) : cues;
          const text = ask.sidecar === 'vtt' ? filmSubtitleVtt(part) : filmSubtitleSrt(part);
          if (text) {
            const file = `${out.slice(0, -CODEC_EXT[codec].length)}.${ask.sidecar}`;
            await writeFile(file, text, 'utf8');
            update(job, { outputs: [out, file] });
          }
        }
        return;
      }
      /* a PNG sequence: frames rendered losslessly into a .mov of PNGs, taken out as files, zipped */
      const scratchDir = /** @type {string} */ (scratch);
      const movie = join(scratchDir, 'frames.mov');
      await renderTo(job, target, movie, opts, signal, 0.8);
      const part = partialOf(out, job.id);
      update(job, { phase: 'copying', progress: 0.82, out: part, outputs: [part] });
      const stem = baseName(job.name, ask);
      await mkdir(join(scratchDir, 'png'));
      await run(['-i', movie, '-c:v', 'copy', '-f', 'image2', '-start_number', '0', join(scratchDir, 'png', '%06d.png')], signal);
      const names = (await readdir(join(scratchDir, 'png'))).sort();
      update(job, { phase: 'packaging', progress: 0.9 });
      await zipFiles(part, names.map((n) => ({ name: `${stem}_${n}`, file: join(scratchDir, 'png', n) })), signal);
      await save(job, part, out);
      update(job, { out, outputs: [out] });
    } finally {
      await clip?.remove();
      await burn?.remove();
      if (scratch) await tidy(scratch);
    }
  }

  /** @param {ExportJob} job @param {string} root @param {string} dir @param {AbortSignal} signal @param {string} [timeline] */
  async function exportGif(job, root, dir, signal, timeline) {
    const ask = /** @type {GifAsk} */ (job.ask);
    const scratch = await mkdtemp(join(tmpdir(), 'openfilm-export-'));
    const burn = await burnedOf(root, ask, false, timeline);
    try {
      /* with subtitles, the frame is the page drawn */
      const stage = burn ? burn.box : await stageOf(root, timeline);
      const frame = burn ? 'native' : ask.frame ?? 'native', fill = ask.fill ?? 'contain';
      const size = gifDims(frameBox(stage, frame, fill), ask.width ?? 640);
      const place = framing(stage, frame, fill, size, false);
      const fps = ask.fps ?? 15;
      const movie = join(scratch, 'gif.mp4');
      update(job, { encoder: 'gif' });
      /* near-lossless picture to make the palette from */
      await renderTo(job, burn ? burn.dir : root, movie, { fps, scale: place.scale, silent: true, timeline, ...(burn ? { root } : {}),
        format: { video: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '8', ...BT709], pix: `${place.vf},${TO_709},format=yuv420p` } }, signal, 0.8);
      const out = freeFile(dir, baseName(job.name, ask), '.gif');
      const part = partialOf(out, job.id);
      update(job, { phase: 'encoding', progress: 0.85, out: part, outputs: [part] });
      await run(['-i', movie, '-filter_complex', '[0:v]split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle', '-loop', '0', part], signal);
      await save(job, part, out);
      update(job, { out, outputs: [out] });
    } finally {
      await burn?.remove();
      await tidy(scratch);
    }
  }

  /** @param {ExportJob} job @param {string} root @param {string} dir @param {AbortSignal} signal @param {string} [timeline] */
  async function exportSound(job, root, dir, signal, timeline) {
    const ask = /** @type {AudioAsk & { range?: [number, number], ranges?: [number, number][] }} */ (job.ask);
    const format = ask.format ?? 'wav';
    const codec = SOUND_CODECS[format];
    if (format === 'mp3' && !(await encoders()).has('libmp3lame')) throw new ExportError('this computer\'s ffmpeg has no MP3 encoder (libmp3lame)');
    update(job, { encoder: codec[1] });
    const probe = await open(root, { timeline, renderRanges: ask.ranges ?? (ask.range ? [ask.range] : []) });
    try {
      const meta = probe.film.meta;
      /* a page without a duration has no end (and no sound: a page has none) */
      const length = meta.duration ?? Infinity;
      const selected = ask.ranges?.map(([from, to]) => ({ from, to: Math.min(to, length) }));
      if (selected?.some((part) => part.to <= part.from)) throw new ExportError('a selected range is outside the film');
      const [from, to] = selected ? [0, selected.reduce((n, part) => n + part.to - part.from, 0)] : ask.range ? [ask.range[0], Math.min(ask.range[1], length)] : [0, length];
      phase(job, 'audio');
      const allClips = await filmSound(probe, selected ? 0 : from, signal);
      const clips = selected ? selectionClips(allClips, selected) : allClips;
      if (!clips.length) throw new ExportError('this film has no sound');
      /** @type {{ suffix: string, clips: typeof clips, mix?: boolean }[]} */
      const plan = [];
      /* named for what each is: the whole mix, or one stem of it */
      if (ask.mix !== false) plan.push({ suffix: ' - mix', clips, mix: true });
      if (ask.stems) {
        for (const role of STEMS) {
          const part = clips.filter((c) => soundStem(relative(root, c.file).split(sep).join('/')) === role);
          if (part.length) plan.push({ suffix: ` - ${role}`, clips: part });
        }
      }
      const base = baseName(job.name, ask);
      /** @type {string[]} */
      const outputs = [];
      for (const [i, step] of plan.entries()) {
        if (signal.aborted) throw new Error('cancelled');
        const out = freeFile(dir, `${base}${step.suffix}`, `.${format}`);
        const part = partialOf(out, job.id);
        outputs.push(part);
        update(job, { phase: 'audio', out: outputs[0], outputs: [...outputs], progress: Math.floor((i / plan.length) * 100) / 100 });
        /* the mix as the film's sound is delivered: brought to the loudness asked (render --loudness), or its peaks
           caught under the ceiling; a stem as it is, for mixing elsewhere */
        if (step.mix && ask.loudness != null) {
          const wav = `${part}.mix.wav`;
          try {
            await mix(step.clips, to - from, wav, ['-c:a', 'pcm_f32le'], { signal });
            phase(job, 'loudness');
            await toLoudness(wav, part, codec, { lufs: ask.loudness, signal });
          } finally { await rm(wav, { force: true }); }
        } else await mix(step.clips, to - from, part, codec, { limit: Boolean(step.mix), signal });
        await save(job, part, out);
        outputs[i] = out;
        update(job, { out: outputs[0], outputs: [...outputs] });
      }
    } finally {
      await probe.close();
    }
  }

  /**
   * Frames of the film drawn at the size asked, as files in `scratch`: one moment (a poster), the seconds `at`, or the
   * middle of each picture clip (clips starting together give one), each named after its clip.
   * @param {ExportJob} job @param {string} root @param {StillsAsk | PosterAsk | SlidesAsk} ask @param {'.png' | '.jpg'} ext
   * @param {string} scratch @param {AbortSignal} signal @param {string} [timeline]
   */
  async function stillFrames(job, root, ask, ext, scratch, signal, timeline) {
    const burn = await burnedOf(root, ask, false, timeline);
    /* footage the browser does not decode (ProRes; HEVC without a chip for it) drawn through a copy it plays: the film's
       video clips, the project's when the film is drawn inside a frame with its subtitles */
    const scope = { timeline, renderRanges: /** @type {[number, number][]} */ ([]) };
    const playable = burn ? filmVideos(root, FILM_FILE, scope) : true;
    const probe = await open(burn ? burn.dir : root, { ...scope, ...(burn ? { root } : {}), playable })
      .catch(async (e) => { await burn?.remove(); throw e; });
    try {
      const meta = probe.film.meta;
      /* with subtitles, the frame is the page drawn */
      const stage = burn ? burn.box : { w: meta.width, h: meta.height };
      const frame = burn ? 'native' : ask.frame ?? 'native', fill = ask.fill ?? 'contain';
      const box = frameBox(stage, frame, fill);
      const size = dimsForShortEdge(box, ask.shortEdge ?? Math.min(box.w, box.h));
      const place = framing(stage, frame, fill, size, false);
      /* a page without a duration has no end, and no middle to take a frame from: only the moments asked for */
      const picked = ask.kind === 'poster' ? ask.at != null : Boolean(ask.at?.length);
      if (meta.duration == null && !picked) throw new ExportError('this page has no duration, so it has no middle or end: say which moments to export');
      const length = meta.duration ?? Infinity;
      const end = Math.max(0, length - 1e-3);
      /* the film's scenes: a still or a slide is named by the one it is in (a page's speaker notes) */
      const cuts = ask.kind === 'poster' ? []
        : [.../** @type {{ id: string, at: number, end: number }[] | null} */ (await probe.film.page.evaluate(() => /** @type {any} */ (window).__filmCuts?.() ?? null)) ?? []]
          .sort((a, b) => a.at - b.at);
      /** the scene showing at `t`: of those that do, the one that started last */
      const sceneAt = (/** @type {number} */ t) => cuts.findLast((c) => c.at <= t && t < c.end)?.id ?? '';
      /** @type {{ t: number, label: string }[]} */
      let moments;
      if (ask.kind === 'poster') moments = [{ t: Math.min(end, ask.at ?? length / 2), label: '' }];
      else if (ask.at?.length) moments = ask.at.map((t) => ({ t: Math.min(end, t), label: sceneAt(Math.min(end, t)) }));
      else {
        moments = [];
        let lastAt = -Infinity;
        for (const c of cuts) {
          if (!(c.end > c.at) || c.at >= length || c.at - lastAt < 0.4) continue;
          lastAt = c.at;
          moments.push({ t: Math.min(end, (c.at + Math.min(c.end, length)) / 2), label: c.id });
        }
        if (!moments.length) moments = [{ t: length / 2, label: '' }];
        moments = moments.slice(0, 120);
      }
      update(job, { phase: 'rendering', framesTotal: moments.length });
      const film = await FilmPage.open(probe.browser, probe.site.url, probe.entry, { scale: place.scale });
      const directPng = ext === '.png' && (frame === 'native' || Math.abs(stage.w / stage.h - size.w / size.h) < 0.01);
      /** @type {{ name: string, file: string, label: string }[]} */
      const files = [];
      try {
        for (const [i, m] of moments.entries()) {
          if (signal.aborted) throw new Error('cancelled');
          await film.seek(m.t);
          const png = await film.capture({ format: 'png' });
          const name = `${String(i + 1).padStart(2, '0')}${m.label ? ` ${safeName(m.label)}` : ''}${ext}`;
          const file = join(scratch, name);
          /* Chromium has already written the final PNG when there is nothing to crop, pad or resize. */
          if (directPng && png.readUInt32BE(16) === size.w && png.readUInt32BE(20) === size.h) await writeFile(file, png);
          else await run(['-f', 'png_pipe', '-i', '-', '-vf', place.vf, '-frames:v', '1', ...(ext === '.jpg' ? ['-q:v', '2'] : []), file], signal, png);
          files.push({ name, file, label: m.label });
          update(job, { framesDone: i + 1, phaseProgress: (i + 1) / moments.length, progress: Math.floor(((i + 1) / moments.length) * 0.9 * 100) / 100 });
        }
      } finally {
        await film.close();
      }
      return { files, size };
    } finally {
      await probe.close();
      await burn?.remove();
    }
  }

  /** A poster or scene stills. @param {ExportJob} job @param {string} root @param {string} dir @param {AbortSignal} signal @param {string} [timeline] */
  async function exportStills(job, root, dir, signal, timeline) {
    const ask = /** @type {StillsAsk | PosterAsk} */ (job.ask);
    const ext = ask.format === 'jpg' ? '.jpg' : '.png';
    const scratch = await mkdtemp(join(tmpdir(), 'openfilm-export-'));
    update(job, { encoder: ext === '.jpg' ? 'mjpeg' : 'png' });
    try {
      const { files } = await stillFrames(job, root, ask, ext, scratch, signal, timeline);
      const base = baseName(job.name, ask);
      const archive = ask.kind === 'stills' && (ask.as === 'zip' || (ask.as !== 'files' && files.length > 1));
      if (archive) {
        const out = freeFile(dir, base, '.zip');
        const part = partialOf(out, job.id);
        update(job, { phase: 'packaging', out: part, outputs: [part] });
        await zipFiles(part, files, signal);
        await save(job, part, out);
        update(job, { out, outputs: [out] });
      } else {
        phase(job, 'saving');
        /** @type {string[]} */
        const outputs = [];
        for (const file of files) {
          if (signal.aborted) throw new Error('cancelled');
          const out = freeFile(dir, ask.kind === 'stills' ? `${base} ${file.name.replace(/\.\w+$/, '')}` : base, ext);
          const part = partialOf(out, job.id);
          outputs.push(part);
          update(job, { out: outputs[0], outputs: [...outputs] });
          await copyFile(file.file, part, fsConstants.COPYFILE_FICLONE);
          await save(job, part, out);
          outputs[outputs.length - 1] = out;
          update(job, { out: outputs[0], outputs: [...outputs] });
        }
      }
    } finally {
      await tidy(scratch);
    }
  }

  /** Slides: the scene stills as a PowerPoint deck or a PDF. @param {ExportJob} job @param {string} root @param {string} dir @param {AbortSignal} signal @param {string} [timeline] */
  async function exportSlides(job, root, dir, signal, timeline) {
    const ask = /** @type {SlidesAsk} */ (job.ask);
    const pdf = ask.format === 'pdf';
    const scratch = await mkdtemp(join(tmpdir(), 'openfilm-export-'));
    update(job, { encoder: pdf ? 'pdf' : 'pptx' });
    try {
      const { files, size } = await stillFrames(job, root, { ...ask, shortEdge: ask.shortEdge ?? 1080 }, '.jpg', scratch, signal, timeline);
      if (signal.aborted) throw new Error('cancelled');
      update(job, { phase: 'packaging', progress: 0.92 });
      const pages = await Promise.all(files.map(async (f) => ({ jpeg: await readFile(f.file), w: size.w, h: size.h, label: f.label })));
      const out = freeFile(dir, baseName(job.name, ask), pdf ? '.pdf' : '.pptx');
      const part = partialOf(out, job.id);
      update(job, { out: part, outputs: [part] });
      if (pdf) await writeFile(part, await slidesPdf(pages));
      else await writePptx(part, pages, job.name, signal);
      await save(job, part, out);
      update(job, { out, outputs: [out] });
    } finally {
      await tidy(scratch);
    }
  }

  /** The film's subtitles as a file. @param {ExportJob} job @param {string} root @param {string} dir */
  async function exportSubtitles(job, root, dir, /** @type {string | undefined} */ timeline) {
    phase(job, 'subtitles');
    const ask = /** @type {SubtitlesAsk & { range?: [number, number], ranges?: [number, number][] }} */ (job.ask);
    const { cues: all } = await subtitlesOf(root, false, timeline);
    const cues = ask.ranges ? filmSubtitleCuesInRanges(all, ask.ranges.map(([from, to]) => [from * 1000, to * 1000])) : ask.range ? filmSubtitleCuesInRange(all, ask.range[0] * 1000, ask.range[1] * 1000) : all;
    const format = ask.format ?? 'srt';
    const text = format === 'vtt' ? filmSubtitleVtt(cues) : format === 'txt' ? filmSubtitleTranscript(cues) : filmSubtitleSrt(cues);
    if (!text) throw new ExportError('this film has no subtitles');
    update(job, { encoder: format });
    const out = freeFile(dir, baseName(job.name, ask), `.${format}`);
    update(job, { phase: 'saving', out, outputs: [out] });
    await writeFile(out, text, 'utf8');
  }

  /**
   * The timeline for an editing program: a folder with the XML, the media it points at, and the subtitles as SRT
   * (see nle.mjs), or a 剪映 or CapCut draft (jianying.mjs) in the app's drafts folder. Made in a hidden folder beside it and moved
   * into place when whole. Several of a project's timelines (`films`): one project holding each (see readNle, nle.mjs
   * nleShared), a file they share made once.
   * @param {ExportJob} job @param {string} root @param {string} out @param {AbortSignal} signal @param {string} [timeline]
   * @param {NleTimelineAsk[]} [films]
   */
  async function exportNle(job, root, out, signal, timeline, films = undefined) {
    const ask = /** @type {NleAsk} */ (job.ask);
    const fcp = ask.format === 'fcpxml';
    const otio = ask.format === 'otio';
    const app = ask.format === 'jianying' || ask.format === 'capcut' ? ask.format : null;
    /* xmeml (Premiere Pro, DaVinci Resolve) is what is left when it is none of the others */
    const xmeml = !fcp && !app && !otio;
    /* a draft goes where its app lists its drafts, when the app is on this computer; a drafts folder that refuses the
       write (security software, or the app's own permissions on it) leaves the draft in the exports folder, said so */
    const draftsDir = app ? drafts(app) : null;
    const dir = draftsDir && await writableFolder(draftsDir) ? draftsDir : out;
    if (draftsDir && dir !== draftsDir) update(job, { draftsRefused: draftsDir });
    if (dir !== out) await sweep(dir, LEFT.output);
    const fps = nleFps(ask.fps ?? 30);
    const mode = ask.audio ?? 'clips';
    const title = safeName(job.name);
    /* how the pages are written: for a draft, `auto` (each page's alpha read in every frame as it is drawn, as Studio
       shows it: an opaque page as H.264, one with any clear pixel as lossless PNG), all `png`, or `prores` (422 HQ and
       4444 the same way); ProRes 4444 or PNG for the other editors */
    const alpha = ask.alpha ?? (app ? 'auto' : 'prores4444');
    const prores = alpha === 'prores' || alpha === 'prores4444';
    const have = await encoders();
    /** how another editor's page with alpha is drawn: PNG (its alpha is exact, ProRes's comes back a little off full),
        or (null) ProRes 4444, whose encoder render picks. A draft's is drawn as the browser draws it (exportNle's page) */
    const pngFormat = !app && alpha === 'png' ? encoding('png', 'master', { w: 0, h: 0 }, fps, have).format : null;
    /* the timelines exported: the one shown, or those asked (`films`: the project's every timeline, those asked
       `chosen`), with the ones they play as clips, which XML and FCPXML hold as sequences of their own (a draft draws them) */
    const several = films !== undefined;
    /** a timeline's film, read when first needed @param {NleTimelineAsk} film */
    const textOf = (film) => (film.text ??= exportTimeline(film.root));
    /** @type {NleTimelineAsk[]} */
    const reading = films ? films.filter((f) => f.chosen)
      : [{ root, folder: relative(timelineOuter(root), root).split(sep).join('/'), name: job.name, chosen: true, text: timeline }];
    if (films && !app) for (let i = 0; i < reading.length; i++) {
      const text = textOf(reading[i]);
      for (const folder of text === undefined ? [] : nestedTimelines(text, reading[i].folder)) {
        const played = films.find((f) => f.folder === folder);
        if (played && !reading.includes(played) && textOf(played) !== undefined) reading.push(played);
      }
    }
    /** a timeline's sequence, as a clip of it in another names it @param {string} folder */
    const keyOf = (folder) => folder || '.';
    update(job, { encoder: prores && !app ? (await hardwareEncoder('prores', have)) ?? 'prores_ks' : 'png' });
    /* A failed probe used to look like a source without sound, silently dropping whole audio tracks while the
       export reported success. Check sound sources before opening the browser, including muted/disabled clips:
       those still belong in the editing project and must be possible to turn back on. */
    /** @type {Map<string, Promise<import('./nle.mjs').SourceFacts>>} */
    const facts = new Map();
    /** @param {string} path @returns {Promise<import('./nle.mjs').SourceFacts>} */
    const factsOf = (path) => {
      const known = facts.get(path);
      if (known) return known;
      const pending = existsSync(path) ? probeSource(path) : Promise.resolve({});
      facts.set(path, pending);
      return pending;
    };
    const final = freeFile(dir, baseName(job.name, ask), '');
    const staging = join(dir, `.${basename(final)}.partial-${process.pid}-${job.id}`);
    /** @type {string[]} each timeline's scratch folder */
    const scratches = [];
    /** @type {Record<string, string>} */
    const draftPictures = {};
    /** @type {Map<string, string>} a project font the texts use, by its path: its name in the draft's media/fonts */
    const textFonts = new Map();
    const rate = nleRate(fps);
    /**
     * A timeline read as the browser plays it (its clips' times, looks and sounds), from its own project's folder.
     * @param {NleTimelineAsk} film @param {import('playwright-core').Browser} probeBrowser
     * @param {(fraction: number) => void} onPrepareProgress
     */
    const readNle = async (film, probeBrowser, onPrepareProgress) => {
      signal.throwIfAborted();
      const root = film.root;
      const timeline = several ? textOf(film) : film.text;
      /* the edit with every track shown: a hidden track comes over disabled, one click from back on, so it is drawn too */
      const doc = timeline !== undefined ? filmDoc(timeline)
        : { stage: await stageOf(root), tracks: [{ clips: [{ src: 'index.html', id: title }] }] };
      const markup = timeline ?? '';
      /* a source out of the project fails the export before anything is drawn */
      for (const track of doc.tracks) for (const row of track.clips) clipPath(root, row.src);
      const media = doc.tracks.flatMap((track) => track.clips).filter((row) => kindOf(row) === 'sound' || kindOf(row) === 'video');
      for (let i = 0; i < media.length; i += 4) {
        signal.throwIfAborted();
        const batch = media.slice(i, i + 4).map((row) => ({ row, path: clipPath(root, row.src) }));
        const sources = await Promise.all(batch.map(({ path }) => factsOf(path)));
        for (const [index, { row, path }] of batch.entries()) {
          const source = sources[index];
          if (kindOf(row) === 'sound' && !source.hasAudio) throw new ExportError(`Cannot export audio clip "${row.id}" (${row.src}): ${existsSync(path) ? 'the file has no readable audio stream' : 'the file is missing'}.`);
          /* another of its file's sounds than the first (film.html's #track=): one the file holds */
          const stream = /** @type {{ stream?: number }} */ (row).stream ?? 1;
          const held = source.sounds ?? (source.hasAudio ? 1 : 0);
          if (stream > 1 && stream > held) throw new ExportError(`Cannot export audio clip "${row.id}" (${row.src}#track=${stream}): the file holds ${held} sound${held === 1 ? '' : 's'}, not a sound ${stream}.`);
          if (source.hasAudio === undefined) throw new ExportError(`Cannot inspect the audio in video clip "${row.id}" (${row.src}); check that the media file can be read.`);
        }
      }
      onPrepareProgress(0.25);
      const { cues, style: shown } = await subtitlesOf(root, true, timeline).catch((error) => {
        if (fcp) throw error;
        return { cues: [], style: null };
      });
      /* the project's markers (.openfilm/markers.json): the .otio carries them; the XMLs and a draft do not yet */
      const markers = otio ? await readMarkers(root) : [];
      const fonts = app ? await jianyingCaptionFonts(cues) : new Map();
      const captionBackup = Boolean(app && cues.some((cue) => captionNeedsRendering(cue.draftLook, fonts)));
      const captionId = `captions-${randomBytes(4).toString('hex')}`;
      const scratch = join(root, '.openfilm', 'cache', 'export', `nle-${process.pid}-${randomBytes(4).toString('hex')}`);
      scratches.push(scratch);
      await mkdir(scratch, { recursive: true });
      await filmElsewhere(root, scratch, { stage: doc.stage, tracks: doc.tracks.map((t) => ({ clips: t.clips })) }, markup);
      /** @type {Map<string, { look: import('./draft-texts.mjs').TextLook | { reason: string }, seconds: number[] }>} */
      const textLooks = new Map();
      /** @type {Map<string, import('./nle.mjs').DraftMotion | { reason: string }>} footage and stills as the draft's editor moves them */
      const pictureMotions = new Map();
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let openTimer;
      let openTimedOut = false;
      const openTask = open(scratch, { root, browser: probeBrowser });
      openTask.then((late) => { if (openTimedOut) void late.close().catch(() => {}); }, () => {});
      const probe = await Promise.race([
        openTask,
        new Promise((_, reject) => {
          openTimer = setTimeout(() => { openTimedOut = true; reject(new ExportError(`Timed out while opening timeline "${film.name}" for inspection.`)); }, 60_000);
        }),
      ]).finally(() => clearTimeout(openTimer));
      /** @type {{ id: string, at: number, end: number, from: number, to: number, speed: number, native: number | null, w: number | null, h: number | null,
       * hasEffect: boolean, draftStyle: import('./jianying.mjs').DraftStyle | null, plainSurface: boolean, fit: string | null, position: string | null, animationTiming?: { durations: number[], delays: number[] } }[]} */
      let loaded;
      /** @type {(import('../lib/host.mjs').FilmSound & { fade?: [number, number], levels?: [number, number][] })[]} */
      const nestedSounds = probe.film.meta.sounds;
      const probeUrl = new URL(probe.entry, probe.site.url);
      let browserVersion = '';
      try {
        browserVersion = probe.browser.version();
        loaded = await probe.film.page.evaluate(() => /** @type {any} */ (window).__filmEditor.stage.clips().map((/** @type {any} */ c) => {
          const css = c.el ? getComputedStyle(c.el) : null;
          const seconds = (/** @type {string} */ value) => value.split(',').map((v) => parseFloat(v) * (v.trim().endsWith('ms') ? 0.001 : 1));
          const timing = css && css.animationName !== 'none' ? { durations: seconds(css.animationDuration), delays: seconds(css.animationDelay) } : null;
          const all = (/** @type {string} */ value, /** @type {string} */ expected) => value.split(',').every((part) => part.trim() === expected);
          const standardMask = !css || css.maskImage === 'none' || (all(css.maskSize, 'auto') && all(css.maskPosition, '0% 0%')
            && all(css.maskOrigin, 'border-box') && all(css.maskClip, 'border-box') && all(css.maskMode, 'match-source'));
          const simple = Boolean(css && standardMask && css.clipPath === 'none' && css.filter === 'none' && css.backdropFilter === 'none'
            && css.mixBlendMode === 'normal' && css.borderRadius === '0px' && css.borderWidth === '0px' && css.boxShadow === 'none'
            && css.backgroundColor === 'rgba(0, 0, 0, 0)' && css.backgroundImage === 'none'
            && !timing);
          const hasEffect = Boolean(css && (css.maskImage !== 'none' || css.clipPath !== 'none' || css.filter !== 'none' || css.opacity !== '1' || timing));
          const draftStyle = css ? { opacity: Number(css.opacity), maskImage: css.maskImage, maskComposite: css.maskComposite, simple } : null;
          const plainSurface = Boolean(css && standardMask && css.maskImage === 'none' && css.clipPath === 'none' && css.filter === 'none'
            && css.backdropFilter === 'none' && css.mixBlendMode === 'normal' && css.borderRadius === '0px' && css.borderWidth === '0px'
            && css.boxShadow === 'none' && css.opacity === '1' && css.backgroundImage === 'none' && !timing
            && css.getPropertyValue('object-view-box') === 'none' && css.transitionDuration.split(',').every((v) => parseFloat(v) === 0));
          return { id: c.id, at: c.at, end: c.end, from: c.span.from, to: c.span.to, speed: c.span.speed, hasEffect, draftStyle, plainSurface,
            fit: css ? css.objectFit : null, position: css ? css.objectPosition : null,
            native: Number.isFinite(c.native) ? c.native : null, w: c.nw ?? null, h: c.nh ?? null,
            ...(timing && [...timing.durations, ...timing.delays].every(Number.isFinite) ? { animationTiming: timing } : {}) };
        }));
        /* a draft's lines of words, read where each shows (its page open then), frame by frame on the draft's rate:
           the editor's own text when it can hold their look (draft-texts.mjs), else drawn as every page is */
        if (app) for (const row of doc.tracks.flatMap((t) => t.clips)) {
          const c = loaded.find((x) => x.id === row.id);
          if (!c || kindOf(row) !== 'page' || !isTextClipSrc(row.src) || row.reverse || !(c.speed > 0) || !(c.end > c.at)) continue;
          signal.throwIfAborted();
          const span = frameSpan(c.at, c.end, rate);
          const seconds = Array.from({ length: Math.max(0, span.end - span.start) }, (_, i) => Math.min(c.end - c.at, Math.max(0, (span.start + i) / rate.fps - c.at)));
          if (!seconds.length) continue;
          await probe.film.seek((c.at + c.end) / 2);
          const look = await probe.film.page.evaluate(sampleTextPage, { id: row.id, times: seconds, pageTimes: seconds.map((s) => c.from + s * c.speed) });
          textLooks.set(row.id, { look, seconds });
        }
        /* a draft's footage and stills the browser would draw (a look, a fade, a motion of their own): the editor's own
           clip, moved by its keyframes as the film moves it, where the browser's frame of it alone is the same picture
           (draft-pictures.mjs); what the editor can't hold stays drawn */
        /* in the order they come on: the probe then only seeks forward (sought back far, a video the host waits on can
           take a second to show its frame) */
        const byStart = (/** @type {{ id: string }} */ r) => loaded.find((x) => x.id === r.id)?.at ?? Infinity;
        const motionRows = app && ask.footage !== 'render' ? doc.tracks.flatMap((t) => t.clips).sort((x, y) => byStart(x) - byStart(y)) : [];
        for (const [mi, row] of motionRows.entries()) {
          const c = loaded.find((x) => x.id === row.id);
          const kind = kindOf(row);
          /* its fades are its opacity's keyframes; another tweak of its look over its time is not read here */
          if (!c || (kind !== 'video' && kind !== 'still') || row.reverse || row.overrides?.some((o) => Object.keys(o).some((k) => k !== 'fade')) || /\.svg$/i.test(row.src)
            || pictureLutsOf(row).length || !(c.speed > 0) || !(c.end > c.at)) continue;
          const fade = fittedFade(clipFade(row), c.end - c.at);
          const probed = await factsOf(clipPath(root, row.src));
          const f = { ...probed, ...(ownSize(probed, c, doc.stage) ?? {}) };
          if (!f.w || !f.h) continue;
          /* what the plan places as it is (nle.mjs containMotion) stays as it was */
          const styled = Boolean(row.class || ownLook(row.style ?? '').length || c.hasEffect || lutsOf(row).length);
          if (!styled && !fade && containMotion(f, doc.stage, row.box, { fit: c.fit ?? undefined, position: c.position ?? undefined }).kind !== 'bake') continue;
          signal.throwIfAborted();
          const span = frameSpan(c.at, c.end, rate);
          const seconds = Array.from({ length: Math.max(0, span.end - span.start) }, (_, i) => Math.min(c.end - c.at, Math.max(0, (span.start + i) / rate.fps - c.at)));
          if (!seconds.length) continue;
          /* Guard each clip inspection with a bounded timeout so a single stalled video seek in Chromium cannot freeze
             multi-timeline draft exports indefinitely at 0%. */
          /** @type {ReturnType<typeof setTimeout> | undefined} */
          let motionTimer;
          let timedOut = false;
          const motionTask = draftPictureMotion(probe.film, { id: row.id, kind, at: c.at, length: c.end - c.at, seconds, fade,
            stage: doc.stage, file: { w: f.w, h: f.h }, drawnBy: layerDrawnBy(row) });
          const inspected = await Promise.race([
            motionTask,
            new Promise((r) => { motionTimer = setTimeout(() => { timedOut = true; r({ reason: 'timed out while inspecting clip' }); }, 30_000); }),
          ]).finally(() => clearTimeout(motionTimer));
          pictureMotions.set(row.id, /** @type {import('./nle.mjs').DraftMotion | { reason: string }} */ (inspected));
          onPrepareProgress(0.35 + 0.6 * ((mi + 1) / Math.max(1, motionRows.length)));
          if (timedOut) {
            /* Stop inspecting further clips on this probe tab so the still-pending motionTask cannot race on probe.film.page;
               the surrounding finally block will close the hung tab cleanly. */
            motionTask.catch(() => {});
            break;
          }
        }
        if (pictureMotions.size) {
          for (const [id, m] of pictureMotions) draftPictures[several ? `${film.name}/${id}` : id] = 'reason' in m ? m.reason : 'native';
          update(job, { draftPictures: { ...draftPictures } });
        }
      } finally {
        await probe.close();
      }
      if (signal.aborted) throw new Error('cancelled');
      const byId = new Map(loaded.map((c) => [c.id, c]));

      const rows = ask.format === 'fcpxml' ? doc.tracks.flatMap((track) => {
        const blocks = track.clips.flatMap((clip) => {
          const c = byId.get(clip.id);
          return c ? [{ id: clip.id, startMs: Math.round(c.at * 1000), endMs: Math.round(c.end * 1000) }] : [];
        });
        const layers = layerBlocks(blocks);
        return (layers.length ? layers : [[]]).map((clips) => ({ kind: trackKind(track), clips }));
      }) : [];
      const badges = rowBadges(rows.map((row) => row.kind));
      const sourceRows = new Map(rows.flatMap((row, i) => row.clips.map((clip) => [clip.id, badges[i]])));

      /** @type {import('./nle.mjs').NlePicture[]} */
      const pictures = [];
      /** @type {import('./nle.mjs').NleSound[]} */
      const sounds = [];
      /** @type {import('./jianying.mjs').JianyingText[]} */
      const texts = [];
      let duration = 0;
      for (const [ti, track] of doc.tracks.entries()) {
        for (const row of track.clips) {
          const c = byId.get(row.id);
          const kind = kindOf(row);
          if (!kind) continue;
          if (!c) throw new ExportError(`Cannot export ${kind === 'sound' ? 'audio' : kind} clip "${row.id}" (${row.src}): the clip did not load.`);
          const path = clipPath(root, row.src);
          const volume = /** @type {{ volume?: number }} */ (row).volume ?? 1;
          const heard = !track.muted && !track.hidden && !row.disabled && volume > 0;
          const fade = fittedFade(clipFade(row), c.end - c.at);
          if (!track.hidden) duration = Math.max(duration, c.end);
          /* a line of words the editor's text can hold: that text, not a picture (its project font beside the media) */
          const read = textLooks.get(row.id);
          const text = read && !('reason' in read.look) ? await jianyingText(read.look, { stage: doc.stage, seconds: read.seconds, length: c.end - c.at, fade,
            fontFile: (url) => {
              const at = new URL(url);
              return at.origin === probeUrl.origin ? inProject(root, decodeURIComponent(at.pathname.slice(1))) : null;
            } }) : null;
          if (text) {
            const span = frameSpan(c.at, c.end, rate);
            /* a project font goes beside the draft's media, once however many stretches use it */
            const placed = (/** @type {import('./jianying-captions.mjs').DraftFont | undefined} */ font, /** @type {boolean} */ own) => {
              if (!font || !own) return font;
              const name = textFonts.get(font.path) ?? freeName(basename(font.path), new Set(textFonts.values()));
              textFonts.set(font.path, name);
              return { name: font.name, path: join(final, 'media', 'fonts', name) };
            };
            const font = placed(text.font, text.ownFont);
            const runs = text.runs.map((r) => {
              const own = placed(r.font, r.ownFont);
              return { from: r.from, to: r.to, look: { css: r.css }, ...(own ? { font: own } : {}), shadow: r.shadow };
            });
            texts.push({ track: ti, start: span.start + text.motion.from, end: span.start + text.motion.to, visible: !track.hidden && !row.disabled,
              words: text.words, look: { css: text.css }, ...(font ? { font } : {}), shadow: text.shadow, place: text.motion.place, keys: text.motion.keys,
              ...(runs.length ? { runs } : {}) });
            continue;
          }
          if (kind !== 'sound') {
            /** @type {import('./nle.mjs').SourceFacts | null} */
            const probed = kind === 'page' ? null : await factsOf(path);
            let f = kind === 'page' ? null : { ...probed, ...(ownSize(probed, c, doc.stage) ?? {}) };
            /* a drawing has no pixels of its own: it is drawn as big as it shows, so the editor doesn't blow it up */
            if (f?.w && f.h && /\.svg$/i.test(row.src)) {
              const k = pictureRect(kind, { w: f.w, h: f.h }, doc.stage, row.box).w / f.w;
              f = { ...f, w: Math.max(1, Math.round(f.w * k)), h: Math.max(1, Math.round(f.h * k)) };
            }
            let draftLook;
            if (app === 'jianying' && ask.footage !== 'render' && kind === 'video' && f?.w && f.h && f.alpha === false
              && c.plainSurface && !fade && !row.overrides?.length && plainFootageCss(markup, row)) {
              const rect = pictureRect(kind, { w: f.w, h: f.h }, doc.stage, row.box);
              // Cover the entire stage so the picture also hides ancestor backgrounds outside its own CSS box.
              if (rect.r === 0 && rect.x === 0 && rect.y === 0 && rect.w === doc.stage.w && rect.h === doc.stage.h
                && (c.fit === 'cover' || Math.abs(rect.w / rect.h - f.w / f.h) < 1e-6)) draftLook = { opacity: 1, rotation: 0, exactPixels: true };
            }
            if (app === 'jianying' && kind === 'video' && f?.w && f.h && !row.class && !fade && !row.overrides?.length) {
              const rect = pictureRect(kind, { w: f.w, h: f.h }, doc.stage, row.box);
              const maskFits = Math.abs(rect.w / rect.h - f.w / f.h) < 1e-6;
              draftLook ??= jianyingClipLook(row.style ?? '', c.draftStyle, rect.r, maskFits);
            }
            const moved = pictureMotions.get(row.id);
            /* another timeline of the export: a clip of its sequence (its sound said once the sounds are read) */
            const into = several && !app && kind === 'page' ? films?.find((f) => f.folder === timelineOfSrc(row.src, film.folder)) : undefined;
            const intoText = into && into !== film ? textOf(into) : undefined;
            const nested = intoText !== undefined && into ? { key: keyOf(into.folder), ...filmDoc(intoText).stage, sound: false, heard, volume } : undefined;
            pictures.push({ id: row.id, kind, src: row.src, path, at: c.at, end: c.end, from: c.from, speed: c.speed, box: row.box,
              ...(nested ? { nested } : {}),
              ...(row.reverse ? { reverse: true, to: c.to } : {}),
              ...(draftLook ? { draftLook } : {}), ...(moved && !('reason' in moved) ? { draftMotion: moved } : {}),
              track: ti, hidden: Boolean(track.hidden || row.disabled), styled: Boolean(row.class || ownLook(row.style ?? '').length || c.hasEffect),
              ...(c.fit ? { fit: c.fit } : {}), ...(c.position ? { position: c.position } : {}), ...(fade ? { faded: true } : {}), facts: f,
              ...(c.animationTiming ? { animationTiming: c.animationTiming } : {}) });
          }
          if (kind === 'sound' || kind === 'video') {
            const f = await factsOf(path);
            /* another of its file's sounds than the first (film.html's #track=): taken out of it into a file of its
               own, which every editor plays (none picks a stream of a file the same way) */
            const stream = /** @type {{ stream?: number }} */ (row).stream ?? 1;
            const own = stream > 1 && f.hasAudio ? await soundOfFile(path, stream, join(scratch, 'sounds'), signal) : null;
            /* its volume over its time, at seconds into it on the film */
            const levels = clipLevels(row, { from: c.from, to: c.to, speed: c.speed });
            if (f.hasAudio) {
              sounds.push({ id: row.id, src: own ? `${row.src}#track=${stream}` : row.src, path: own ?? path, at: c.at, from: c.from, to: c.to, speed: c.speed, volume,
                enabled: heard, role: soundStem(row.src), track: ti, sourceRow: sourceRows.get(row.id), facts: own ? await factsOf(own) : f,
                ...(own ? { extracted: `${basename(row.src).replace(/\.[^.]+$/, '')} - sound ${stream}` } : {}),
                ...(kind === 'video' ? { picture: row.id } : {}), ...(row.reverse ? { reverse: true } : {}), ...(fade ? { fade } : {}), ...(levels ? { levels } : {}) });
            }
          } else if (kind === 'page' && (((xmeml || otio) && compoundFolder(row.src)) || timelineOfSrc(row.src, film.folder) !== null)) {
            /* The rendered picture is silent. Use the compound sounds the preview has already placed and trimmed
               on the outer timeline, including nested cuts, fades and gain. Another timeline's: in every editor, as
               its sequence's own where it is a clip of that (`within`) */
            const within = timelineOfSrc(row.src, film.folder) !== null ? row.id : undefined;
            for (const sound of nestedSounds.filter((s) => s.clip.startsWith(`${row.id}/`))) {
              checkSound(sound);
              if (sound.to === undefined || sound.to <= sound.from) continue;
              const url = new URL(sound.src, probeUrl);
              const src = decodeURIComponent(url.pathname.slice(1));
              const source = url.origin === probeUrl.origin ? inProject(root, src) : null;
              if (!source) throw new ExportError(`Cannot export audio clip "${sound.clip}": ${sound.src} is not a project path.`);
              const f = await factsOf(source);
              if (f.hasAudio === undefined) throw new ExportError(`Cannot inspect the audio in compound clip "${sound.clip}" (${src}); check that the media file can be read.`);
              const stream = sound.stream ?? 1;
              if (stream > (f.sounds ?? 1)) throw new ExportError(`Cannot export audio clip "${sound.clip}" (${src}#track=${stream}): the source does not have this audio stream.`);
              if (!f.hasAudio) continue;
              const own = stream > 1 ? await soundOfFile(source, stream, join(scratch, 'sounds'), signal) : null;
              sounds.push({ id: sound.clip, src: own ? `${src}#track=${stream}` : src, path: own ?? source,
                at: sound.at, from: sound.from, to: sound.to, speed: sound.speed, volume: sound.volume, enabled: heard,
                role: soundStem(src), track: ti, facts: own ? await factsOf(own) : f,
                ...(own ? { extracted: `${basename(src).replace(/\.[^.]+$/, '')} - sound ${stream}` } : {}),
                ...(sound.reverse ? { reverse: true } : {}), ...(sound.fade ? { fade: sound.fade } : {}), ...(sound.levels?.length ? { levels: sound.levels } : {}),
                ...(within !== undefined ? { within } : {}) });
            }
          }
        }
      }
      for (const p of pictures) if (p.nested) p.nested.sound = sounds.some((s) => s.within === p.id);
      const empty = !pictures.length && !sounds.length && !texts.length;
      if (empty && !several) throw new ExportError('the film is empty');

      /* The browser remains the authority for caption layouts, project fonts and effects a native text cannot draw.
         Keep the words as a disabled native track, alongside the separate transparent appearance layer. */
      if (captionBackup) {
        pictures.push({ id: captionId, kind: 'page', src: 'captions', path: join(scratch, 'captions.html'),
          at: 0, end: duration, from: 0, speed: 1, track: -1, hidden: false, facts: null });
      }
      return { ...film, root, doc, markup, head: markup.split(/<body\b/i)[0], cues, shown, markers, fonts, captionBackup, captionId, scratch,
        pictures, sounds, texts, duration, byId, browserVersion, empty };
    };
    try {
      /** @type {Awaited<ReturnType<typeof readNle>>[]} */
      const read = new Array(reading.length);
      /* Reuse a single headless browser across all timelines and inspect timelines across bounded-parallel tabs
         (preserving exact timeline order) while sharing the deduplicated ffprobe facts cache and reporting
         monotonic preparing progress so multi-timeline exports stay fast and never appear frozen at 0%. */
      const probeBrowser = await launch();
      try {
        const readProgress = new Array(reading.length).fill(0);
        const reportPreparing = () => {
          const avg = readProgress.reduce((sum, v) => sum + v, 0) / Math.max(1, reading.length);
          const next = Math.min(0.12, Math.round((0.01 + 0.11 * avg) * 100) / 100);
          if (next > job.progress) update(job, { phase: 'preparing', progress: next });
        };
        update(job, { phase: 'preparing', progress: Math.max(job.progress, 0.01) });
        const probeConcurrency = Math.min(reading.length, Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2) || 2)));
        await eachLimited(reading.map((film, ti) => ({ film, ti })), probeConcurrency, async ({ film, ti }) => {
          read[ti] = await readNle(film, probeBrowser, (frac) => {
            if (frac > readProgress[ti]) {
              readProgress[ti] = frac;
              reportPreparing();
            }
          });
          readProgress[ti] = 1;
          reportPreparing();
        });
      } finally {
        await probeBrowser.close().catch(() => {});
      }
      /* a timeline asked for with nothing in it is left out, unless another plays it */
      const playedKeys = new Set(read.flatMap((t) => t.pictures.flatMap((p) => (p.nested ? [p.nested.key] : []))));
      const kept = read.filter((t) => !t.empty || playedKeys.has(keyOf(t.folder)));
      if (!kept.some((t) => t.chosen)) throw new ExportError('the film is empty');

      await mkdir(join(staging, 'media'), { recursive: true });
      const shared = nleShared();
      const engine = app ? await draftEngineVersion() : '';
      /** A timeline planned: its stems mixed, its clips on the editor's tracks. @param {(typeof kept)[number]} t */
      const planOf = async (t) => {
        const { doc, sounds, duration, scratch } = t;
        /* stems: each role's sound mixed (what is heard: muted tracks and silenced clips out) */
        /** @type {Map<import('./nle.mjs').SoundRole, string>} */
        const stems = new Map();
        if (mode === 'stems') {
          update(job, { phase: 'audio', progress: Math.max(job.progress, 0.12) });
          for (const role of STEMS) {
            const part = sounds.filter((x) => x.enabled && x.role === role);
            if (!part.length) continue;
            if (signal.aborted) throw new Error('cancelled');
            const file = join(scratch, `${role}.wav`);
            await mix(part.map((x) => ({ file: x.path, at: x.at, from: x.from, to: x.to, volume: x.volume, speed: x.speed, reverse: x.reverse,
              ...(x.fade || x.levels?.length ? { fade: { in: x.fade?.[0] ?? 0, out: x.fade?.[1] ?? 0, length: (x.to - x.from) / x.speed, skip: 0,
                ...(x.levels?.length ? { levels: x.levels } : {}) } } : {}) })),
              duration || 0.001, file, SOUND_CODECS.wav);
            stems.set(role, file);
          }
        }
        const plan = planNleTimeline({ stage: doc.stage, duration: duration || 0.001, pictures: t.pictures, sounds },
          { title: several ? safeName(t.name) : title, fps, audio: mode, media: ask.media ?? 'copy', mediaDir: join(final, 'media'), stems: [...stems.keys()],
            audioTracks: fcp || app || otio ? 'source' : 'roles', alpha: prores ? 'prores4444' : 'png', editable: Boolean(app), embeddedAudio: Boolean(app), footage: ask.footage ?? 'auto',
            /* Premiere Pro and DaVinci Resolve: footage drawn with its look comes as itself too, under the drawing; the
               sound of a timeline played as a clip is heard on the one playing it (Resolve drops a nested sequence's audio) */
            originals: xmeml, ...(xmeml ? { nestedSound: /** @type {const} */ ('out') } : {}), shared, ...(several ? { key: keyOf(t.folder) } : {}) });
        return { ...t, stems, plan, cache: app ? draftCache(t.root, `${engine}:${t.browserVersion}`) : null };
      };
      /** @typedef {Awaited<ReturnType<typeof planOf>>} Planned */
      /** @type {Planned[]} */
      const timelines = [];
      for (const [ti, t] of kept.entries()) {
        timelines.push(await planOf(t));
        const next = Math.min(0.15, Math.round((0.12 + 0.03 * ((ti + 1) / Math.max(1, kept.length))) * 100) / 100);
        if (next > job.progress) update(job, { progress: next });
      }
      /** @type {Map<import('./nle.mjs').NleFile, { ctx: Planned, plans: import('./nle.mjs').NleTimeline[] }>} each file: the timeline it is drawn or made for, and every plan that plays it */
      const owner = new Map();
      for (const t of timelines) for (const file of t.plan.files) {
        const known = owner.get(file);
        if (!known) owner.set(file, { ctx: t, plans: [t.plan] });
        else if (!known.plans.includes(t.plan)) known.plans.push(t.plan);
      }
      const ownerOf = (/** @type {import('./nle.mjs').NleFile} */ file) => {
        const known = owner.get(file);
        if (!known) throw new Error(`no timeline makes ${file.path}`);
        return known;
      };
      /* a clip two timelines draw alike (one made as a copy of the other): drawn once, the clips of both on that file */
      if (several && !(app && ask.footage === 'render')) {
        /** @type {Map<string, import('./nle.mjs').NleFile>} */
        const drawnAs = new Map();
        for (const t of timelines) for (const file of [...t.plan.files]) {
          const job = file.job;
          if (job.kind !== 'render' || job.clip === t.captionId || owner.get(file)?.ctx !== t) continue;
          const track = t.doc.tracks.find((tr) => tr.clips.some((c) => c.id === job.clip));
          const row = track?.clips.find((c) => c.id === job.clip);
          const p = t.pictures.find((x) => x.id === job.clip);
          if (!track || !row || !p) continue;
          const key = JSON.stringify({ head: movedFilmText(t.head, t.folder, ''), stage: t.doc.stage, muted: Boolean(track.muted),
            row: { ...row, src: srcOutOf(row.src, t.folder), at: undefined }, native: t.byId.get(job.clip)?.native ?? null,
            picture: { kind: p.kind, from: p.from, to: p.to, speed: p.speed, reverse: p.reverse, timing: p.animationTiming, motion: p.draftMotion },
            job, frames: file.durationFrames, video: file.video, audio: file.audio });
          const first = drawnAs.get(key);
          if (!first) { drawnAs.set(key, file); continue; }
          t.plan.files.splice(t.plan.files.indexOf(file), 1, ...(t.plan.files.includes(first) ? [] : [first]));
          for (const track of [...t.plan.video, ...t.plan.audio]) for (const clip of track.clips) if (clip.fileId === file.id) clip.fileId = first.id;
          ownerOf(first).plans.push(t.plan);
          owner.delete(file);
        }
      }
      const staged = (/** @type {import('./nle.mjs').NleFile} */ f) => join(staging, 'media', basename(f.path));
      const rgbProfile = alpha === 'auto' && have.has('libx264rgb') ? await draftRgbProfile(app) : null;
      const rleProfile = alpha === 'auto' && have.has('qtrle') ? await draftRleProfile(app) : null;
      /** @type {Record<string, unknown>[]} */ const mediaStats = [];
      const reportMedia = (/** @type {Record<string, unknown>} */ stats) => { mediaStats.push(stats); update(job, { mediaStats: [...mediaStats] }); };
      const restoreCrop = (/** @type {import('./nle.mjs').NleFile} */ file, /** @type {import('./draft-media.mjs').Crop | null} */ crop) => {
        if (!crop || !file.video) return;
        file.video.w = crop.w; file.video.h = crop.h;
        for (const plan of ownerOf(file).plans) for (const track of plan.video) for (const clip of track.clips) if (clip.fileId === file.id) {
          /* a layer cut to what it draws: the part of its file it keeps, moved by the same motion */
          const layer = clip.draftMotion?.layer;
          if (layer) {
            const kx = layer.w / layer.rect.w, ky = layer.h / layer.rect.h;
            const rect = { x: layer.rect.x + crop.x / kx, y: layer.rect.y + crop.y / ky, w: crop.w / kx, h: crop.h / ky };
            clip.draftMotion = { ...editorMotion(layer.motion, { w: plan.width, h: plan.height }, { rect, scale: (kx + ky) / 2 }), layer: { ...layer, rect, w: crop.w, h: crop.h } };
            continue;
          }
          clip.motion = { scale: 100, center: { h: (crop.x + crop.w / 2) / plan.width - 0.5, v: (crop.y + crop.h / 2) / plan.height - 0.5 } };
          clip.rasterCrop = crop;
        }
      };
      const restoreParts = (/** @type {import('./nle.mjs').NleFile} */ file, /** @type {import('./draft-media.mjs').DraftPart[] | null} */ parts) => {
        if (!parts?.length || !file.video) return;
        const held = ownerOf(file);
        const base = { ...file, video: { ...file.video } };
        const files = parts.map((part, i) => ({ ...base, id: i ? `${base.id}.part-${i}` : base.id, path: draftPartPath(base.path, part.suffix),
          durationFrames: part.to - part.from, video: { ...base.video, alpha: !part.opaque } }));
        Object.assign(file, files[0]);
        for (const more of files.slice(1)) owner.set(more, held);
        for (const plan of held.plans) {
          plan.files.push(...files.slice(1));
          for (const track of plan.video) track.clips = track.clips.flatMap((clip) => clip.fileId === base.id
            ? parts.map((part, i) => ({ ...clip, id: i ? `${clip.id}.part-${i}` : clip.id, fileId: files[i].id,
              start: clip.start + part.from, end: clip.start + part.to, in: 0, out: part.to - part.from })) : [clip]);
        }
      };

      /* each web page (and each picture Basic Motion can't place) drawn alone, full frame, with alpha. Several are drawn at
         once, the longest first, with as many browsers in all as one render of every frame would get (render.mjs
         defaultWorkers), shared by their frames (shareOf), kept from page to page in one process (drawer); a PNG page's
         pictures are thinned while the next ones draw. One that fails stops the others */
      const renders = [...owner.keys()].filter((f) => f.job.kind === 'render').sort((a, b) => framesOf(b) - framesOf(a));
      const totalFrames = renders.reduce((n, f) => n + framesOf(f), 0);
      const tick = frames(job, 0.88, 0.15);
      /** @type {Map<string, number>} */
      const drawnFrames = new Map();
      const budget = machine();
      /* a draft's pages are drawn as the browser draws them (page): a browser each, nothing encoding beside it */
      const largest = timelines.map((t) => t.doc.stage).reduce((a, b) => (a.w * a.h >= b.w * b.h ? a : b));
      const each = app && (alpha === 'auto' || alpha === 'png') ? drawingMemory(largest) : undefined;
      let free = renderWorkerLimit(job.ask.workers, totalFrames, budget, each);
      /* Auto: as many as the processor takes (memory aside), the memory free read again while every browser is drawing
         and a page waits for one (moreWorkers), once the browsers last started have drawn ten seconds (a browser just
         started has yet to take what it will) */
      const most = job.ask.workers == null ? defaultWorkers({ ...budget, available: Infinity }, totalFrames) : free;
      let granted = free, grantedAt = Date.now();
      const postWorkers = postprocessingLimit(free, availableParallelism());
      const takePost = workGate(postWorkers);
      update(job, { renderWorkers: renders.length ? free : 0, postWorkers: renders.length ? postWorkers : 0 });
      /* the chip's ProRes until one of the pages has to do without it: the rest do without it too */
      let hardware = true;
      const stop = new AbortController();
      const quit = () => stop.abort();
      signal.addEventListener('abort', quit, { once: true });
      /* the pages' browsers, started once for all of them */
      const pool = drawer();
      /** @type {Set<Promise<void>>} */
      const drawing = new Set();
      /** @type {Promise<void>[]} */
      const pages = [];
      /** @type {unknown} */
      let failed = null;
      /**
       * A draft's page written as it is drawn, as editors play it best: ProRes 422 HQ, drawn again at the first pixel
       * that shows through as ProRes 4444 (the result says which, `clear`); or footage drawn opaque on the film's
       * background (`h264`, nothing under it): H.264 at master quality, BT.709 like a video export, on the graphics
       * chip where its master was measured and held (x264's master beside it, for a picture the chip would not keep:
       * render's keepsChange), else x264's.
       * @param {(how: Record<string, unknown>) => Promise<{ clear?: boolean }>} draw @param {'h264' | 'prores'} codec
       * @param {{ w: number, h: number }} stage
       */
      const asEditorsPlay = async (draw, codec, stage) => {
        /** @param {string | null} encoder */
        const formats = async (encoder) => {
          if (codec !== 'h264') return { format: prores709(encoder ?? 'prores_ks', false), clear: prores709(encoder ?? 'prores_ks', true) };
          const made = encoding('h264', 'master', stage, rate.fps, have, encoder, encoder ? await holdsQuality(encoder) : false);
          const cpu = made.encoder === 'libx264' ? null : encoding('h264', 'master', stage, rate.fps, have, null, false);
          const pix = YUV_709('yuv420p');
          return { format: { video: [...made.format.video, ...H264_709], pix }, ...(cpu ? { keepsChange: { video: [...cpu.format.video, ...H264_709], pix } } : {}) };
        };
        const chip = await hardwareEncoder(codec, have);
        try {
          return await draw(await formats(chip));
        } catch (e) {
          /* the chip's encoder gave up partway: the page again without it, and the rest of this launch does without it (a
             full disk is no encoder's doing) */
          if (!chip || stop.signal.aborted || diskFull(e) || !/^ffmpeg/.test(e instanceof Error ? e.message : '')) throw e;
          broken(chip);
          return draw(await formats(null));
        }
      };
      /* a 4:2:0 picture wants even dimensions: a frame drawn at an odd size loses its last column or row, as render's own */
      const EVEN = 'crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0';
      /**
       * An opaque page's H.264 from its frames as drawn (every frame, as many as its place), as editors play it best:
       * master quality, BT.709 like a video export; on the graphics chip where its master was measured and held and the
       * page's changes are kept (keeps-change.mjs: a grain or a dither the chip would hold still, told from a few
       * moments of the page), else x264's. A chip that gives up partway is not asked again this launch. → the encoder.
       * @param {string} from @param {string} to @param {{ w: number, h: number }} stage
       */
      const opaqueH264 = async (from, to, stage) => {
        const fps = rate.fps;
        const pix = `${EVEN},${YUV_709('yuv420p')}`;
        const made = async (/** @type {string | null} */ chip) => encoding('h264', 'master', stage, fps, have, chip, chip ? await holdsQuality(chip) : false);
        let chip = await hardwareEncoder('h264', have);
        if (chip && (await made(chip)).encoder !== chip) chip = null;
        if (chip) {
          const video = [...(await made(chip)).format.video, ...H264_709];
          const moments = momentsOf(0, await countFrames(from));
          /* a moment's frames read from the file at their times (each a whole picture: -ss lands on it) */
          const check = await keepsChange(moments, async (run) => ({ input: ['-ss', String(Math.max(0, (run[0] - 0.5) / fps)), '-i', from, '-frames:v', String(run.length)], data: Buffer.alloc(0) }),
            { format: { video, pix } }).catch(() => ({ kept: false }));
          if (!check.kept) chip = null;
        }
        const encode = async (/** @type {string | null} */ chip) => {
          const { encoder, format } = await made(chip);
          await withNvencSlot(encoder, () => run(['-i', from, '-map', '0:v:0', '-an', '-vf', pix, '-r', ffmpegRate(exactRate(fps)), ...format.video, ...H264_709, to], stop.signal), stop.signal);
          return encoder;
        };
        try {
          return await encode(chip);
        } catch (e) {
          if (!chip || stop.signal.aborted || diskFull(e) || !/^ffmpeg/.test(e instanceof Error ? e.message : '')) throw e;
          broken(chip);
          return encode(null);
        }
      };
      /**
       * A draft's page drawn as the browser drew it (`drawnFile`: its PNGs, every frame), finished in one pass: each
       * picture kept once, for as long as it shows (keepChanges: by its bytes; 剪映 plays a picture its own length), its
       * alpha read in every one (draftAlpha). Opaque in every frame (`auto`): H.264 from every frame (opaqueH264). Else
       * cut to what any frame draws (draftCrop), its color multiplied by its alpha where anything shows through (the
       * editors draw a video's color so), as QuickTime Animation or PNG, whichever is smaller (draftCodec; Animation
       * only where the editor was checked to play it), each picture lasting until the next (finishDraftPicture).
       * 剪映 11.8.0's RGB profile splits a page's opaque stretches off, as before (splitDraftPng).
       * @param {import('./nle.mjs').NleFile} file @param {import('./nle.mjs').NlePicture} p @param {string} drawnFile
       * @returns {Promise<FinishedPage>}
       */
      const finishPage = async (file, p, drawnFile) => {
        const { ctx, plans } = ownerOf(file);
        const fps = rate.fps;
        const at = performance.now();
        const keptFile = `${staged(file)}.kept.mov`;
        try {
          const kept = await keepChanges(drawnFile, stop.signal, 'png', keptFile);
          const read = await draftAlpha(kept.file, stop.signal, fps);
          const readSeconds = (performance.now() - at) / 1000;
          const encodeAt = performance.now();
          /** @param {Omit<FinishedPage, 'keptFrames' | 'readSeconds' | 'encodeSeconds'>} more @returns {FinishedPage} */
          const done = (more) => ({ keptFrames: kept.kept, readSeconds, encodeSeconds: (performance.now() - encodeAt) / 1000, ...more });
          if (alpha === 'auto' && read.spans.every((s) => s.opaque)) {
            const encoder = await opaqueH264(drawnFile, staged(file), ctx.doc.stage);
            return done({ read, crop: null, parts: null, codec: 'h264', encoder, transparentCodecs: [] });
          }
          const fw = file.video?.w ?? ctx.doc.stage.w, fh = file.video?.h ?? ctx.doc.stage.h;
          const crop = read.frames === kept.kept ? draftCrop(read.crop, { w: fw - (fw % 2), h: fh - (fh % 2) }) : null;
          const premultiply = read.spans.some((s) => !s.opaque);
          const placements = plans.flatMap((plan) => plan.video).flatMap((t) => t.clips).filter((c) => c.fileId === file.id);
          const collisions = Array.from({ length: 15 }, (_, i) => draftPartPath(file.path, `.part-${i + 1}`).normalize('NFD').toLowerCase());
          const split = !!rgbProfile && p.kind === 'page' && !crop && placements.length === 1 && placements[0].in === 0 && !placements[0].speed
            && !plans.flatMap((plan) => plan.files).some((f) => f !== file && collisions.includes(f.path.normalize('NFD').toLowerCase()));
          const codec = !split && rleProfile && premultiply ? await draftCodec(kept.file, kept.kept, { fps, crop, premultiply, signal: stop.signal }) : 'png';
          await finishDraftPicture(kept.file, staged(file), { fps, crop, premultiply, codec, signal: stop.signal });
          /** @type {import('./draft-media.mjs').DraftPart[] | null} */ let parts = null;
          /** @type {Record<string, unknown>[]} */ const transparentCodecs = [];
          if (split) {
            parts = await splitDraftPng(staged(file), read, { fps, frames: file.durationFrames, signal: stop.signal });
            if (rleProfile) for (const part of parts ?? [{ suffix: '', opaque: false }]) if (!part.opaque) {
              const result = await compactDraftPng(draftPartPath(staged(file), part.suffix), { fps, signal: stop.signal });
              if (result) transparentCodecs.push({ suffix: part.suffix, ...result });
              if (result?.codec === 'png') await keepChanges(draftPartPath(staged(file), part.suffix), stop.signal);
            }
          }
          return done({ read, crop, parts, codec, transparentCodecs });
        } finally {
          await Promise.all([rm(drawnFile, { force: true }), rm(keptFile, { force: true })]);
        }
      };
      /** @param {import('./nle.mjs').NleFile} file @param {number} workers @param {() => void} drawn */
      const page = async (file, workers, drawn) => {
        const started = performance.now();
        const { ctx, plans } = ownerOf(file);
        const { root, doc, markup, cues, captionId, pictures, byId, duration, cache } = ctx;
        const { clip: id, frames, fullSource, layer, time: played } = /** @type {Extract<import('./nle.mjs').NleMediaJob, { kind: 'render' }>} */ (file.job);
        /* a layer several clips play, each from its own point at its own speed: its clips end where it does at most */
        const shared = Boolean(fullSource || played);
        const p = /** @type {import('./nle.mjs').NlePicture} */ (pictures.find((x) => x.id === id));
        const row = doc.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
        const frameHolds = id === captionId ? staticCaptionFrames(root, doc, { markup, fps: rate.fps, frames }) : null;
        const cacheKey = cache?.keyOf({ head: ctx.head, stage: doc.stage, row: row ?? { captions: cues, tracks: doc.tracks.filter((t) => t.captions) }, frames, fullSource,
          fps: rate.fps, alpha, rgbProfile, rleProfile, frameHolds, footage: ask.footage, job: { ...file.job, clip: row?.id ?? 'captions' } });
        const hit = cache && cacheKey ? await cache.get(cacheKey, staged(file)) : null;
        if (hit) {
          file.durationFrames = hit.durationFrames;
          for (const t of plans.flatMap((plan) => plan.video)) for (const c of t.clips) if (c.fileId === file.id && hit.durationFrames < frames) {
            c.out = shared ? Math.min(c.out, hit.durationFrames) : hit.durationFrames;
            c.end = c.start + Math.round((c.out - c.in) / (c.speed ?? 1));
          }
          restoreCrop(file, hit.crop);
          restoreParts(file, hit.parts);
          drawnFrames.set(file.id, framesOf(file));
          tick([...drawnFrames.values()].reduce((n, d) => n + d, 0), totalFrames);
          const bytes = (await Promise.all((hit.parts ?? [{ suffix: '' }]).map((/** @type {{suffix:string}} */ part) => stat(draftPartPath(staged(file), part.suffix))))).reduce((n, s) => n + s.size, 0);
          reportMedia({ clip: several ? `${ctx.name}/${id}` : id, cached: true, bytes, seconds: (performance.now() - started) / 1000, crop: hit.crop, parts: hit.parts });
          return;
        }
        /** @type {string[]} */ let dependencies = [];
        /** @type {Map<string, string>} */ let dependencySignatures = new Map();
        let cacheable = false;
        let renderSeconds = 0;
        let heldFrames = 0;
        /** its renders' seeks and captures, their counts and milliseconds @type {Record<string, number>} */
        const drawing = {};
        const native = byId.get(id)?.native ?? p.facts?.duration ?? Infinity;
        /* as long as its frames on the sequence: a page holds its last frame (its seconds at its speed), a still lasts as
           long as it is told */
        const seconds = frames / rate.fps;
        const time = played ? [played[0], Math.min(native, played[1])]
          : p.kind === 'video'
            ? p.reverse && p.to != null ? [Math.max(p.from, p.to - seconds * p.speed), p.to] : [p.from, Math.min(native, p.from + seconds * p.speed)]
            : [p.from, p.from + seconds * (p.speed > 0 ? p.speed : 1)];
        /* a draft's page with no clear pixel in any frame needs no alpha (each frame's alpha is read, so it is what
           Studio shows): H.264 (finishPage), or ProRes 422 HQ drawn again with its alpha as 4444 at the first pixel that
           shows through (`prores`). By default a rendered layer keeps its transparency so it can be moved over other
           footage. In legacy render mode a draft's footage or still with no picture under it can be drawn opaque on the
           film's own background. Overlaps are checked on the sequence's frame grid. */
        const own = frameSpan(p.at, p.end, rate);
        const ground = app && ask.footage === 'render' && alpha !== 'png' && p.kind !== 'page' && !played && !pictures.some((q) => {
          const span = frameSpan(q.at, q.end, rate);
          return q !== p && q.track >= p.track && span.start < own.end && own.start < span.end;
        });
        /* a draft's page with its alpha (`auto`, `png`) is drawn as the browser draws it (render's AS_DRAWN: its PNGs,
           every frame, nothing encoded while the browsers draw; a picture its documents say has not changed taken once,
           render's holdStill), and finished after in one pass (finishPage) */
        const asDrawn = Boolean(app) && (alpha === 'auto' || alpha === 'png') && !ground;
        const drawnFile = asDrawn ? `${staged(file)}.drawn.mov` : staged(file);
        try {
          const one = id === captionId ? await captionFilm(root, doc, duration, markup)
            : layer ? await layerFilm(root, id, layer, time, doc, markup, played ? 1 : undefined)
            : fullSource ? await sourceClipFilm(root, p, native, doc, markup)
            : await clipFilm(root, id, { change: { time, disabled: undefined }, doc, timeline: markup });
          try {
            /** @param {Record<string, unknown>} how @param {string} [to] */
            const draw = async (how, to = staged(file)) => {
              const result = await pool.render([one.dir], {
                root, alpha: !ground, silent: true, fps: rate.fps, out: to, signal: stop.signal, workers, dependencies: true,
                ...(frameHolds ? { frameHolds } : {}),
                ...(ground ? { format: how.format, ...(how.keepsChange ? { keepsChange: how.keepsChange } : {}) } : how),
                /* frames as drawn are encoded once they are all drawn (finishPage): the encoder is said then */
                onEncoder: (/** @type {string} */ encoder) => { if (encoder !== 'copy') update(job, { encoder, rate: 0, etaMs: null }); },
                /* a page drawn again counts from where it was: it holds until the second drawing passes it */
                onProgress: (/** @type {number} */ done) => {
                  drawnFrames.set(file.id, Math.max(drawnFrames.get(file.id) ?? 0, done));
                  tick([...drawnFrames.values()].reduce((n, d) => n + d, 0), totalFrames);
                },
              });
              if (result.encoder !== job.encoder && result.encoder !== 'copy') update(job, { encoder: result.encoder });
              dependencies = result.dependencies ?? [];
              dependencySignatures = new Map(result.dependencySignatures ?? []);
              cacheable = result.cacheable === true;
              heldFrames = result.heldFrames ?? 0;
              noteDrawing(job, result);
              for (const [k, v] of Object.entries(result.drawing ?? {})) drawing[k] = (drawing[k] ?? 0) + v;
              return result;
            };
            if (asDrawn) await draw({ format: AS_DRAWN, holdStill: true }, drawnFile);
            else if (app && alpha !== 'png') await asEditorsPlay(draw, alpha === 'prores' ? 'prores' : 'h264', doc.stage);
            else if ((await draw(pngFormat ? { format: pngFormat } : { hardware })).encoder === 'prores_ks') hardware = false;
          } finally {
            await one.remove();
          }
        } finally {
          renderSeconds = (performance.now() - started) / 1000;
        }
        // A completed page keeps its browser permits until a postprocessing slot is ready. This bounds the waiting
        // media and memory, while allowing the GPU to draw the next page alongside a bounded CPU stage.
        const postWaitingAt = performance.now();
        const releasePost = await takePost(stop.signal);
        const postWaitSeconds = (performance.now() - postWaitingAt) / 1000;
        drawn();
        try {
          /* a source shorter than its place by a frame of rounding: the clip ends where its picture does */
          const made = await countFrames(drawnFile);
          if (made > 0 && made !== frames) {
            file.durationFrames = made;
            for (const t of plans.flatMap((plan) => plan.video)) for (const c of t.clips) if (c.fileId === file.id) {
              c.out = shared ? Math.min(c.out, made) : made;
              c.end = c.start + Math.round((c.out - c.in) / (c.speed ?? 1));
            }
          }
          const sourceFrames = file.durationFrames;
          const postStarted = performance.now();
          /** @type {Awaited<ReturnType<typeof finishPage>> | null} */
          const finished = asDrawn ? await finishPage(file, p, drawnFile) : null;
          if (finished) {
            restoreCrop(file, finished.crop);
            restoreParts(file, finished.parts);
            if (finished.encoder && finished.encoder !== job.encoder) update(job, { encoder: finished.encoder });
          }
          const parts = finished?.parts ?? null;
          /* A rendered picture still owns the sound recorded with it. Put that sound on the rendered media's clock;
             clip gain, mute and fades remain editable in the draft instead of becoming detached audio clips. */
          const audio = /** @type {Extract<import('./nle.mjs').NleMediaJob, { kind: 'render' }>} */ (file.job).audio;
          if (audio) {
            const seconds = file.durationFrames / rate.fps;
            const temp = `${staged(file)}.audio.mov`;
            try {
              await run(['-i', staged(file), '-ss', String(audio.from), '-t', String(audio.to - audio.from), '-i', audio.path,
                '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy',
                '-af', `${audioDirection(audio)},${tempo(audio.speed)},apad=whole_dur=${seconds},atrim=0:${seconds}`,
                '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', String(file.audio?.channels ?? 2), '-t', String(seconds), temp], stop.signal);
              await rename(temp, staged(file));
            } finally { await rm(temp, { force: true }); }
          }
          const bytes = (await Promise.all((parts ?? [{ suffix: '' }]).map((part) => stat(draftPartPath(staged(file), part.suffix))))).reduce((n, s) => n + s.size, 0);
          const stats = { clip: several ? `${ctx.name}/${id}` : id, kind: p.kind, workers, cached: false, frames: file.durationFrames, bytes, seconds: (performance.now() - started) / 1000,
            renderSeconds, heldFrames, ...(Object.keys(drawing).length ? { drawing } : {}), postWaitSeconds, postSeconds: (performance.now() - postStarted) / 1000,
            ...(finished ? { keptFrames: finished.keptFrames, readSeconds: finished.readSeconds, encodeSeconds: finished.encodeSeconds, codec: finished.codec,
              crop: finished.crop, alphaSpans: finished.read.spans.length, parts, rgbProfile, rleProfile, transparentCodecs: finished.transparentCodecs } : {}) };
          const cacheStarted = performance.now();
          if (cache && cacheKey && cacheable) await cache.put(cacheKey, staged(file), dependencies, { crop: finished?.crop ?? null, durationFrames: sourceFrames, parts }, file.path,
            (parts ?? [{ suffix: '' }]).map((part) => part.suffix), dependencySignatures).catch(() => {});
          Object.assign(stats, { cacheWriteSeconds: (performance.now() - cacheStarted) / 1000, seconds: (performance.now() - started) / 1000 });
          reportMedia(stats);
        } finally {
          releasePost();
          if (asDrawn) await rm(drawnFile, { force: true });
        }
      };
      try {
        let left = totalFrames;
        for (const file of renders) {
          while (!free && !failed) {
            /* every browser drawing: as many more as the memory free now takes (Auto), read every few seconds */
            const growing = Boolean(each) && granted < most, since = Date.now() - grantedAt;
            const more = growing && since >= 10_000 ? moreWorkers(granted, most, /** @type {number} */ (each)) : 0;
            if (more) {
              free += more;
              granted += more;
              grantedAt = Date.now();
              update(job, { renderWorkers: granted });
              break;
            }
            /** @type {ReturnType<typeof setTimeout> | undefined} */
            let timer;
            await Promise.race([...drawing, ...(growing ? [new Promise((r) => { timer = setTimeout(r, Math.max(5_000, 10_000 - since)); })] : [])]);
            clearTimeout(timer);
          }
          if (failed) break;
          const workers = shareOf(free, framesOf(file), left, renderWorkerLimit(job.ask.workers, framesOf(file), budget, each));
          left -= framesOf(file);
          free -= workers;
          /* Browser permits return once a bounded postprocessing slot is ready; waiting pages retain theirs. */
          /** @type {() => void} */
          let drawn = () => {};
          const slot = new Promise((r) => { drawn = () => r(undefined); }).then(() => { drawing.delete(slot); free += workers; });
          drawing.add(slot);
          pages.push(page(file, workers, drawn).catch((e) => {
            failed ??= e;
            stop.abort();
          }).finally(drawn));
        }
        await Promise.all(pages);
      } finally {
        signal.removeEventListener('abort', quit);
        await pool.close();
      }
      if (signal.aborted) throw new Error('cancelled');
      if (failed) throw failed;

      update(job, { phase: 'encoding', progress: 0.9, rate: 0, etaMs: null });
      const others = [...owner.keys()].filter((f) => f.job.kind !== 'render' && f.job.kind !== 'link');
      /** @type {import('playwright-core').Browser | null} */
      let browser = null;
      try {
        for (const [i, file] of others.entries()) {
          if (signal.aborted) throw new Error('cancelled');
          const make = file.job;
          const to = staged(file);
          phase(job, make.kind === 'copy' || make.kind === 'stem' ? 'copying' : 'encoding');
          /* a clone where the disk makes one (clone.mjs): at once, and no more room taken */
          if (make.kind === 'copy') await cloneFile(make.from, to);
          else if (make.kind === 'stem') await cloneFile(/** @type {string} */ (ownerOf(file).ctx.stems.get(make.role)), to);
          else if (make.kind === 'raster') {
            browser ??= await launch();
            await rasterize(browser, make.from, make.w, make.h, to);
          } else if (make.kind === 'transcode') {
            await transcode(make, to, signal, file.video, Boolean(app));
            // Full video conversions can retain timecode; use the produced file's metadata, not the original's.
            if (!app && !fcp && !otio && file.video && !make.segment) file.timecode = (await probeSource(to)).timecode;
          }
          update(job, { progress: Math.floor((0.9 + 0.08 * ((i + 1) / others.length)) * 100) / 100 });
        }
      } finally {
        await browser?.close();
      }

      update(job, { phase: 'packaging', progress: 0.98 });
      if (timelines.some((t) => t.captionBackup)) await writeFile(join(staging, 'Caption appearance.txt'), [
        'Subtitle appearance and editable text', '',
        'The captions video layer preserves the original subtitle positions, project fonts and effects with transparency.',
        'The hidden "Subtitles (editable backup)" text track retains the words and timing.',
        'To edit the text in this editor, hide the captions video layer and enable the text backup, then choose its font and style.',
        'Editing the backup does not update the rendered appearance layer. Re-export from the original project to keep its exact style.', '',
      ].join('\n'), 'utf8');
      if (ask.footage === 'source') await writeFile(join(staging, 'Original media.txt'), [
        'Original-media editing project', '',
        ask.media === 'link' ? 'Original media is referenced at its existing paths. Keep those files available; relink them if moved.'
          : 'Complete original media is copied into the media folder, without cutting or re-encoding the source videos.',
        'Unprocessed footage on the timeline retains original in/out points, speed and handles.',
        'The target editor must support the original video codecs.',
        'Clips with effects use rendered media for the timeline range, with the complete original video kept separately.', '',
      ].join('\n'), 'utf8');
      if (app) {
        /* the project fonts its texts are in, beside its media (the draft names them where it will be) */
        if (textFonts.size) await mkdir(join(staging, 'media', 'fonts'), { recursive: true });
        for (const [from, name] of textFonts) await cloneFile(from, join(staging, 'media', 'fonts', name));
        /* the app on Windows reads draft_content.json, on a Mac draft_info.json: the same draft in both. Several
           timelines: one draft, each in Timelines/<its id>/, the first the draft's own (jianying.mjs) */
        const library = draftLibrary();
        const drafts = timelines.map((t) => ({ t, id: randomUUID().toUpperCase() }));
        /* the subtitles' language: a translation shown alone is in its own; else told from the words (jianying.mjs) */
        const made = drafts.map(({ t, id }) => jianyingDraft(t.plan, { app, name: basename(final), folder: final, root: dir, cues: t.cues, fonts: t.fonts,
          captionBackup: t.captionBackup, texts: t.texts, language: t.shown?.bilingual ? null : t.shown?.language, ...(several ? { library, id } : {}) }));
        const info = JSON.stringify(made[0].info);
        await writeFile(join(staging, 'draft_info.json'), info, 'utf8');
        await writeFile(join(staging, 'draft_content.json'), info, 'utf8');
        await writeFile(join(staging, 'draft_meta_info.json'), JSON.stringify(made[0].meta), 'utf8');
        if (several) {
          for (const [i, { id }] of drafts.entries()) {
            const timelineInfo = JSON.stringify(made[i].info);
            await mkdir(join(staging, 'Timelines', id), { recursive: true });
            await writeFile(join(staging, 'Timelines', id, 'draft_info.json'), timelineInfo, 'utf8');
            await writeFile(join(staging, 'Timelines', id, 'draft_content.json'), timelineInfo, 'utf8');
          }
          const listed = jianyingTimelines(drafts.map(({ t, id }) => ({ id, name: t.name })));
          await writeFile(join(staging, 'Timelines', 'project.json'), JSON.stringify(listed.project), 'utf8');
          await writeFile(join(staging, 'timeline_layout.json'), JSON.stringify(listed.layout), 'utf8');
        }
      } else if (!several) {
        const [{ plan, cues, markers }] = timelines;
        const srt = filmSubtitleSrt(cues);
        if (srt) await writeFile(join(staging, `${title}.srt`), srt, 'utf8');
        if (otio) {
          await writeFile(join(staging, `${title}.otio`), `${JSON.stringify(otioDocument(plan, { markers, mediaBase: final }), null, 2)}\n`, 'utf8');
          await writeFile(join(staging, 'notes.txt'), otioNotes(title, markers, placeMarkers(markers, plan)), 'utf8');
        } else {
          const xml = fcp ? fcpxmlDocument(plan, { cues }) : xmemlDocument(plan);
          await writeFile(join(staging, `${title}.${fcp ? 'fcpxml' : 'xml'}`), xml, 'utf8');
        }
      } else {
        /* several: each timeline's subtitles beside it, and one document holding every sequence (FCPXML: one event, a
           project each, the ones only played by others compound clips) */
        for (const t of timelines.filter((x) => x.chosen)) {
          const srt = filmSubtitleSrt(t.cues);
          if (srt) await writeFile(join(staging, `${title} - ${safeName(t.name)}.srt`), srt, 'utf8');
        }
        const xml = fcp ? fcpxmlDocument(timelines.map((t) => ({ timeline: t.plan, cues: t.cues, project: t.chosen })), { name: job.name })
          : xmemlDocument(timelines.map((t) => t.plan), { name: job.name });
        await writeFile(join(staging, `${title}.${fcp ? 'fcpxml' : 'xml'}`), xml, 'utf8');
      }
      if (signal.aborted) throw new Error('cancelled');
      if (!(await readdir(join(staging, 'media'))).length) await rmdir(join(staging, 'media'));
      await save(job, staging, final);
      const media = existsSync(join(final, 'media')) ? (await readdir(join(final, 'media'))).sort().map((n) => join(final, 'media', n)) : [];
      const first = app ? 'draft_info.json' : fcp ? '.fcpxml' : otio ? '.otio' : '.xml';
      const top = (await readdir(final)).filter((n) => n !== 'media').sort((a, b) => Number(!a.endsWith(first)) - Number(!b.endsWith(first)) || a.localeCompare(b));
      /* the XML (the draft) first: "Show in Finder" shows the first */
      const outputs = [...top.map((n) => join(final, n)), ...media];
      update(job, { out: outputs[0], outputs });
    } finally {
      for (const scratch of scratches) await tidy(scratch);
      await tidy(staging);
    }
  }

  /**
   * The project itself (see projectFiles): a zip holding its folder, or the folder, under the name asked for or else
   * the project's. Copied a piece at a time, so its footage can be any size; a link to a file is copied as the file.
   * @param {ExportJob} job @param {string} root @param {string} dir @param {AbortSignal} signal
   */
  async function exportProject(job, root, dir, signal) {
    const ask = /** @type {ProjectAsk} */ (job.ask);
    const title = baseName(job.name, ask);
    const files = await projectFiles(root, ask.parts ?? [], resolve(dir));
    await checkProjectMedia(root, files);
    const total = Math.max(1, files.reduce((n, f) => n + f.size, 0));
    phase(job, (ask.as ?? 'zip') === 'zip' ? 'packaging' : 'copying');
    let told = 0;
    const copied = (/** @type {number} */ bytes) => {
      if (Date.now() - told < 200 && bytes < total) return;
      told = Date.now();
      update(job, { phaseProgress: bytes / total, progress: Math.floor((bytes / total) * 99) / 100 });
    };
    if ((ask.as ?? 'zip') === 'zip') {
      const out = freeFile(dir, title, '.zip');
      const part = partialOf(out, job.id);
      update(job, { out: part, outputs: [part] });
      await zipFiles(part, files.map((f) => ({ name: `${title}/${f.name}`, file: f.file })), signal, copied);
      await save(job, part, out);
      update(job, { out, outputs: [out] });
      return;
    }
    const final = freeFile(dir, title, '');
    const staging = join(dir, `.${basename(final)}.partial-${process.pid}-${job.id}`);
    try {
      let bytes = 0;
      /* its footage as clones where the disk makes them (clone.mjs: at once, no more room taken), a few files at a
         time: a project of web pages is thousands of small files, and each waits on the disk, not the processor */
      await eachLimited(files, COPIES_AT_ONCE, async (f) => {
        if (signal.aborted) throw new Error('cancelled');
        const to = join(staging, ...f.name.split('/'));
        await mkdir(dirname(to), { recursive: true });
        await cloneFile(f.file, to, { size: f.size });
        copied(bytes += f.size);
      });
      await mkdir(staging, { recursive: true });
      await save(job, staging, final);
      update(job, { out: final, outputs: [final] });
    } finally {
      await tidy(staging);
    }
  }

  /**
   * An export the same as `made` but for its name: `made`'s files, cloned under this one's name beside them (on APFS at
   * once, taking no more room), a sidecar with its file.
   * @param {ExportJob} job @param {ExportJob} made @param {string} dir
   */
  async function cloneOf(job, made, dir) {
    phase(job, 'copying');
    const main = made.outputs[0];
    const ext = extname(main);
    const out = freeFile(dir, baseName(job.name, job.ask), ext);
    const stem = main.slice(0, main.length - ext.length);
    /** @type {string[]} */
    const outputs = [];
    for (const file of made.outputs) {
      const to = file === main ? out : `${out.slice(0, out.length - ext.length)}${file.slice(stem.length)}`;
      outputs.push(to);
      update(job, { out, outputs: [...outputs] });
      await cloneFile(file, to);
      /* a clone keeps the dates of the file it was made from: this export is made now */
      const now = new Date();
      await utimes(to, now, now).catch(() => {});
    }
    update(job, { encoder: made.encoder, alpha: made.alpha });
  }

  async function next() {
    if (running || closing) return;
    /* the oldest waiting: the list is newest first, and exports run in the order asked */
    const job = jobs.findLast((j) => j.status === 'waiting');
    if (!job) return;
    running = true;
    /** @type {() => void} */
    let finished = () => {};
    idle = new Promise((r) => { finished = () => r(undefined); });
    const { root, folder, abort, twin, timeline, films } = /** @type {NonNullable<ReturnType<typeof work.get>>} */ (work.get(job.id));
    try {
      update(job, { status: 'running', phase: 'preparing', startedAt: Date.now() });
      await mkdir(folder, { recursive: true });
      /* what an export Studio could not finish left behind, gone before this one starts */
      await Promise.all([sweep(folder, LEFT.output), sweep(join(root, '.openfilm', 'cache', 'export'), LEFT.scratch),
        sweep(join(root, '.openfilm', 'cache', 'render'), LEFT.parts), sweep(join(root, '.openfilm', 'cache', 'seek'), LEFT.copy)]);
      abort.signal.throwIfAborted();
      const kind = job.ask.kind;
      /* the same export as one made just before it (asked together), but for its name: that one's files, cloned */
      const made = twin ? jobs.find((j) => j.id === twin && j.status === 'done' && j.outputs.length) : undefined;
      if (made) await cloneOf(job, made, folder);
      else if (kind === 'video') await exportVideo(job, root, folder, abort.signal, timeline);
      else if (kind === 'gif') await exportGif(job, root, folder, abort.signal, timeline);
      else if (kind === 'audio') await exportSound(job, root, folder, abort.signal, timeline);
      else if (kind === 'subtitles') await exportSubtitles(job, root, folder, timeline);
      else if (kind === 'slides') await exportSlides(job, root, folder, abort.signal, timeline);
      else if (kind === 'nle') await exportNle(job, root, folder, abort.signal, timeline, films);
      else if (kind === 'project') await exportProject(job, root, folder, abort.signal);
      else await exportStills(job, root, folder, abort.signal, timeline);
      if (abort.signal.aborted) throw new Error('cancelled');
      const bytes = job.outputs.reduce((n, f) => n + (existsSync(f) ? statSync(f).size : 0), 0);
      update(job, { status: 'done', progress: 1, phase: null, etaMs: null, bytes, finishedAt: Date.now() });
    } catch (e) {
      const failedPhase = job.phase ?? 'preparing';
      /* what a cancelled or failed export left half written is not an export */
      for (const f of job.outputs) await rm(f, { force: true }).catch(() => {});
      const ended = { phase: null, audioPhase: null, etaMs: null, outputs: [], out: undefined, finishedAt: Date.now() };
      const said = e instanceof Error ? e.message : String(e);
      /* a full disk is the person's to fix, said plainly (in ffmpeg's words it is lines of its own) */
      const full = diskFull(e);
      const error = full ? 'the disk is full: free up some space, then export again' : said;
      update(job, abort.signal.aborted ? { ...ended, status: 'cancelled' } : { ...ended, status: 'failed', error, ...(full ? { diskFull: true } : {}) });
      if (!abort.signal.aborted) recordProblem({ area: 'export', step: job.ask.kind, what: said, project: root,
        code: full ? 'ENOSPC' : /** @type {{ code?: string }} */ (e)?.code ?? `export-${failedPhase}` });
    } finally {
      exportLog(job, phasesOf.get(job) ?? [], undefined, drawnOf.get(job));
      work.delete(job.id);
      running = false;
      finished();
      next();
    }
  }

  /**
   * @param {{ id: string, name: string, path: string }} project @param {ExportAsk} ask @param {string} folder @param {string} [twin] @param {string} [timeline]
   * @param {NleTimelineAsk[]} [films]
   */
  function queue(project, ask, folder, twin, timeline, films) {
    /** @type {ExportJob} */
    const job = {
      id: randomBytes(6).toString('hex'), project: project.id, name: project.name, label: ask.label ?? '', kind: ask.kind, ask,
      status: 'waiting', progress: 0, phase: null, phaseAt: null, phaseProgress: null, audioPhase: null, framesDone: 0, framesTotal: 0, rate: 0, etaMs: null, encoder: null,
      outputs: [], bytes: null, alpha: null, at: Date.now(), startedAt: null, finishedAt: null,
    };
    jobs.unshift(job);
    work.set(job.id, { root: project.path, folder, abort: new AbortController(), twin, timeline, films });
    onChange({ ...job, outputs: [] });
    return job;
  }

  return {
    /** Queue an export of the project at `root`. @param {{ id: string, name: string, path: string }} project @param {ExportAsk} ask @param {{ folder?: string }} [where] */
    start(project, ask, where = {}) {
      ask = checked(ask);
      const film = ask.kind === 'project' ? undefined : exportTimeline(project.path);
      const timeline = ask.kind === 'video' && ask.captions === false && film !== undefined ? captionsLeftOut(film) : film;
      const queued = { ...queue(project, ask, folderOf(where.folder), undefined, timeline) };
      next();
      return queued;
    },
    /**
     * Queue several exports at once (`{ jobs: [ask…], folder? }`): all of them, or, when one is wrong, none. An editing
     * project of several timelines (NleAsk `timelines`) takes them from `more.timelines`, the project's every one in
     * its order (each with the id of the project it is opened as), and is named `more.name`, the whole project's.
     * @param {{ id: string, name: string, path: string }} project @param {{ jobs?: unknown, folder?: unknown, filmRev?: string }} body
     * @param {{ timelines?: { id: string, path: string, folder: string, name: string }[], name?: string }} [more]
     */
    startAll(project, body, more = {}) {
      /* Up to 100 selected stretches for each of the destinations a single export could already queue. */
      if (!Array.isArray(body?.jobs) || !body.jobs.length || body.jobs.length > 2400) throw new ExportError('jobs: a list of 1 to 2400 exports');
      const asks = body.jobs.map((ask) => checked(/** @type {ExportAsk} */ (ask)));
      const folder = folderOf(body.folder);
      const rev = typeof body.filmRev === 'string' ? body.filmRev : undefined;
      const timeline = asks.some((ask) => ask.kind !== 'project') ? exportTimeline(project.path, rev) : undefined;
      /* each editing project of several timelines: every one of the project's, those asked read now (the one shown as
         it is shown), in their order */
      const filmsOf = (/** @type {ExportAsk} */ ask) => {
        if (ask.kind !== 'nle' || !ask.timelines) return undefined;
        const all = more.timelines ?? [];
        const asked = /** @type {string[]} */ (ask.timelines);
        if (asked.some((id) => !all.some((t) => t.id === id))) throw new ExportError('timelines: one of them is not one of this project\'s', 404);
        return all.map((t) => {
          const chosen = asked.includes(t.id);
          const shown = resolve(t.path) === resolve(project.path);
          /** @type {NleTimelineAsk} */
          const film = { root: t.path, folder: t.folder, name: t.name, chosen };
          if (chosen) film.text = shown ? timeline : exportTimeline(t.path);
          if (chosen && film.text === undefined) throw new ExportError(`the timeline "${t.name}" has no film yet`, 409);
          return film;
        });
      };
      const films = asks.map(filmsOf);
      /* asks the same but for their name (platforms that take the same frame, size and rate: 抖音, 快手, 视频号) are
         drawn once, and the others get that one's files */
      /** @type {Map<string, string>} */
      const first = new Map();
      const queued = asks.map((ask, i) => {
        const { preset, label, ...rest } = /** @type {ExportAsk & { preset?: string }} */ (ask);
        const same = ask.kind === 'video' || ask.kind === 'gif' ? JSON.stringify(rest, Object.keys(rest).sort()) : null;
        const several = films[i];
        const job = several ? queue({ ...project, name: more.name ?? project.name }, ask, folder, undefined, undefined, several)
          : queue(project, ask, folder, same ? first.get(same) : undefined, ask.kind === 'project' ? undefined : timeline);
        if (same && !first.has(same)) first.set(same, job.id);
        return { ...job };
      });
      next();
      return queued;
    },
    /** The exports of a project, newest first (those of this launch). */
    list: (/** @type {string} */ projectId) => jobs.filter((j) => j.project === projectId).map((j) => ({ ...j, outputs: [...j.outputs] })),
    /** Cancel a waiting or running export. */
    cancel(/** @type {string} */ id) {
      const job = jobs.find((j) => j.id === id);
      if (!job) throw new ExportError('no such export', 404);
      if (job.status === 'waiting') { work.delete(id); update(job, { status: 'cancelled', finishedAt: Date.now() }); return; }
      const running = work.get(id);
      if (!running || running.abort.signal.aborted) return;
      /* said at once: stopping a render takes a moment (its browsers and encoders closing) */
      update(job, { cancelling: true, etaMs: null });
      running.abort.abort();
    },
    /** The dialog reads the caption count and track type together. */
    async captionInfo(/** @type {string} */ root) {
      const info = await captions(root).catch(() => null);
      return { subtitles: info ? filmSubtitleShown(info.cues, info.style).filter((cue) => cue.durMs > 0 && cue.text.trim()).length : 0,
        captionTracks: Boolean(info?.tracks) };
    },
    /** Whether an export is waiting or running. */
    busy: () => work.size > 0 || jobs.some((j) => j.status === 'waiting'),
    /**
     * Stop everything (Studio is closing): what waits is cancelled, what runs stops. Resolves once the running export has
     * cleaned up after itself (its half-made files gone), or after STOP_WAIT_MS.
     */
    stopAll() {
      closing = true;
      for (const job of jobs) if (job.status === 'waiting') { work.delete(job.id); update(job, { status: 'cancelled', finishedAt: Date.now() }); }
      for (const { abort } of work.values()) abort.abort();
      return Promise.race([idle, new Promise((r) => { setTimeout(r, STOP_WAIT_MS).unref(); })]);
    },
  };
}

/**
 * render (plugins/film/lib/render.mjs) in a process of its own (render-worker.mjs), as an editor's export runs apart from the editor:
 * what breaks in its browsers or encoders ends that export, said in its error, and never Studio. Same arguments and
 * result as render; `signal` asks it to stop, and it is ended if it has not after a few seconds.
 * @param {string[]} args @param {Record<string, any>} opts @returns {Promise<{ out: string, encoder: string, lines: string[], ranges?: [number, number][] }>}
 */
function render(args, opts) {
  const { signal, onProgress, onPrepare, onSoftware, onEncoder, onPhase, onAudioPhase, ...rest } = opts;
  return new Promise((done, fail) => {
    if (signal?.aborted) return fail(new Error('cancelled'));
    const child = startRenderWorker([], ['ignore', 'inherit', 'pipe', 'ipc']);
    /* before it is told what to render, so every browser and encoder it starts starts below too */
    below(child);
    let said = '';
    child.stderr?.on('data', (d) => { said = (said + d).slice(-4000); process.stderr.write(d); });
    let settled = false;
    /** @param {() => void} end */
    const settle = (end) => { if (settled) return; settled = true; signal?.removeEventListener('abort', cancel); end(); };
    function cancel() {
      if (child.connected) child.send({ type: 'cancel' });
      /* its browsers and encoders with it: on Windows ending a process leaves its children running */
      setTimeout(() => killProcess(child), 5000).unref();
    }
    signal?.addEventListener('abort', cancel, { once: true });
    child.on('message', (/** @type {any} */ m) => {
      if (m?.type === 'progress') onProgress?.(m.done, m.total);
      else if (m?.type === 'prepare') onPrepare?.(m.k);
      else if (m?.type === 'software') onSoftware?.();
      else if (m?.type === 'encoder') onEncoder?.(m.encoder);
      else if (m?.type === 'phase') onPhase?.(m.phase);
      else if (m?.type === 'audioPhase') onAudioPhase?.(m.phase);
      else if (m?.type === 'done') settle(() => done(m.result));
      else if (m?.type === 'failed') settle(() => fail(Object.assign(new Error(m.error), { code: m.code })));
    });
    child.on('error', (e) => settle(() => fail(e)));
    child.on('exit', (code, sig) => settle(() => {
      const last = said.trim().split('\n').filter((l) => l.trim() && !/^\s+at /.test(l)).pop();
      fail(new Error(signal?.aborted ? 'cancelled' : `the renderer stopped (${sig ?? `exit ${code}`})${last ? `: ${last.slice(0, 300)}` : ''}`));
    }));
    child.send({ args, opts: rest });
  });
}

/**
 * Renders in one process of their own (render-worker.mjs `--pool`) that share its browsers: an editing project's
 * pages, drawn several at once and page after page, start a browser once rather than for each page, and one whose
 * browser crashed or stopped answering is drawn again in new ones. `render` takes render's arguments and gives its
 * result, as the one-shot render does; `close` ends the process and every browser (after the last page, or on cancel).
 * A process that dies fails every render still in it.
 */
function drawer() {
  const child = startRenderWorker(['--pool'], ['ignore', 'inherit', 'pipe', 'ipc']);
  below(child);
  let said = '';
  child.stderr?.on('data', (d) => { said = (said + d).slice(-4000); process.stderr.write(d); });
  /** @type {Map<string, { onProgress?: (done: number, total: number) => void, onPrepare?: (k: number) => void, onEncoder?: (encoder: string) => void, done: (r: any) => void, fail: (e: Error) => void, signal?: AbortSignal }>} */
  const jobs = new Map();
  /** @type {Error | null} */
  let gone = null;
  let next = 0;
  child.on('message', (/** @type {any} */ m) => {
    const job = jobs.get(m?.id);
    if (!job) return;
    if (m.type === 'progress') job.onProgress?.(m.done, m.total);
    else if (m.type === 'prepare') job.onPrepare?.(m.k);
    else if (m.type === 'encoder') job.onEncoder?.(m.encoder);
    else if (m.type === 'done' || m.type === 'failed') {
      jobs.delete(m.id);
      if (m.type === 'done') job.done(m.result);
      else job.fail(new Error(job.signal?.aborted ? 'cancelled' : m.error));
    }
  });
  const end = (/** @type {Error} */ e) => {
    gone ??= e;
    for (const [id, job] of jobs) { jobs.delete(id); job.fail(job.signal?.aborted ? new Error('cancelled') : e); }
  };
  child.on('error', end);
  child.on('exit', (code, sig) => {
    const last = said.trim().split('\n').filter((l) => l.trim() && !/^\s+at /.test(l) && !/drawn again in new browsers$/.test(l)).pop();
    end(new Error(`the renderer stopped (${sig ?? `exit ${code}`})${last ? `: ${last.slice(0, 300)}` : ''}`));
  });
  return {
    /** @param {string[]} args @param {Record<string, any>} opts @returns {Promise<{ out: string, encoder: string, clear?: boolean, heldFrames?: number, gpu?: { renderer: string, switches: string[] }, drawing?: Record<string, number>, dependencies?: string[], dependencySignatures?: [string, string][], cacheable?: boolean, lines: string[] }>} */
    render(args, opts) {
      const { signal, onProgress, onPrepare, onEncoder, ...rest } = opts;
      return new Promise((done, fail) => {
        if (signal?.aborted) return fail(new Error('cancelled'));
        if (gone) return fail(gone);
        const id = String(++next);
        const cancel = () => { if (child.connected) child.send({ type: 'cancel', id }); };
        signal?.addEventListener('abort', cancel, { once: true });
        const off = () => signal?.removeEventListener('abort', cancel);
        jobs.set(id, { onProgress, onPrepare, onEncoder, signal, done: (r) => { off(); done(r); }, fail: (e) => { off(); fail(e); } });
        child.send({ type: 'render', id, args, opts: rest });
      });
    },
    /** Ends the process: what still draws stops, the browsers close; ended outright if it has not after a few seconds. */
    async close() {
      if (child.exitCode != null || child.signalCode != null) return;
      const exited = new Promise((r) => child.once('exit', r));
      if (child.connected) child.send({ type: 'close' });
      /* its browsers and encoders with it: on Windows ending a process leaves its children running */
      const kill = setTimeout(() => killProcess(child), 6000);
      await exited;
      clearTimeout(kill);
    },
  };
}

/** How many frames a file of an editing project is drawn with: a page's or a still's, 0 for anything else. @param {import('./nle.mjs').NleFile} file */
const framesOf = (file) => (file.job.kind === 'render' ? file.job.frames : 0);

/**
 * How many of the `free` browsers a page of `frames` draws with, when `left` frames are still to be drawn (its own
 * included): its share by its frames, at least one, and no more than it would get alone (`alone`). Pages of a film each
 * draw with one, several at once, so no browser is started for a few frames; a long page gets more.
 * @param {number} free @param {number} frames @param {number} left @param {number} alone
 */
export const shareOf = (free, frames, left, alone) => Math.max(1, Math.min(free, alone, Math.ceil((free * frames) / Math.max(1, left))));

/** A number as render's range takes it: plain digits, no exponent. @param {number} n */
const num = (n) => String(Number(n.toFixed(3)));

