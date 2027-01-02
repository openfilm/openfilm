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
 *   { kind: 'video', codec?, frame?, fill?, shortEdge?, fps?, quality?, bitrate?, maxrate?, audio?, clip?, scale?, preset?, sidecar?, sidecarTracks?, timecodes?, loudness?, captions? }
 *       codec    h264 (default) | hevc | vp9 | prores422hq | prores4444 | hevc_alpha | png (a zipped PNG sequence);
 *                vp9, prores4444, hevc_alpha and png keep transparency
 *       frame    native (default), or a ratio W:H from 1:10 to 10:1 (16:9, 9:16, 4:5, 2.39:1…): a delivery frame around
 *                the film, which is fitted with bars (fill: 'contain', default) or fills it and is cropped (fill: 'cover')
 *       shortEdge the picture's short side in pixels (default: the film's own size)
 *       clip     only this clip of film.html (by id), from its start, at the stage's size × `scale` (default 1)
 *       encoderMode  auto, software, or apple-only for hardware H.264/HEVC on Apple silicon.
 *                In apple-only mode bitrate targets an average, with no peak or file-size guarantee.
 *       bitrate  the picture's average bits a second (BITRATE_RANGE), instead of a quality: a delivery's rate or
 *                size, for h264, hevc and vp9 (see targetEncoding)
 *       maxrate  with a bitrate, its peaks over a second, bitrate to twice it (default: a fifth over); a file size's
 *                bitrate is asked with its peaks at it, so the file never comes out over
 *       preset   a platform's name, for the file name
 *       sidecar  'srt' | 'vtt' | 'txt': the subtitles as a file beside the video too
 *       timecodes  prefix each TXT cue with its start time in the export
 *       sidecarTracks  'visible' merges visible caption tracks into the file. Omit for the usual first track.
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
 *   { kind: 'subtitles', format?: 'srt' (default) | 'vtt' | 'txt', sidecarTracks?: 'visible', timecodes?: boolean }   the film's subtitle cues as a file (txt: a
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
import { compositionName } from './composition-summary.mjs';
import { execFile, spawn } from 'node:child_process';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { createInflate } from 'node:zlib';
import { promisify } from 'node:util';
import { verifiedWindowsBrowser, waitForHeadlessInstallation } from 'openfilm/browser';
import { memoryError } from 'openfilm/kernel/browser-memory';
import { gradeDevice, startMediaCopy } from 'openfilm/kernel/seekable';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, constants as fsConstants, existsSync, lstatSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, open as openFile, readdir, readFile, readlink, realpath, rename, rm, rmdir, stat, statfs, utimes, writeFile } from 'node:fs/promises';
import { availableParallelism, cpus, freemem, homedir, release, setPriority, tmpdir, totalmem } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { FilmPage, FrameError, PageFrameError, launch } from '../lib/host.mjs';
import { prepareRenderWorker, RendererStoppedError, rendererStopped, startRenderWorker } from './render-process.mjs';
import { STUDIO_SHUTDOWN } from '../lib/render-resume.mjs';
import { OutputFolderError, prepareOutputFolder } from './output-access.mjs';
import { openExportFolder } from './export-folder.mjs';
import { externalDestination, requireDestination, observeStage, discardStage, queuedVolume, requireQueuedVolume, observeDraftStage, isOriginalDraftStage, discardEmptyDraftStage } from './export-volume.mjs';
import { isCompanion, nameRetries, publishFile, publishFolder, removePublishedFile, renameSafely } from './export-publish.mjs';
export { renameSafely } from './export-publish.mjs';
import { recoverMoviePairs } from './movie-pair.mjs';
import { appleHardwareDelivery, alphaCompositeFilter, appleSoftwareHevc10, usesAppleSoftwareHevc10, alternateWindowsEncoder, broken, BT709, H264_709, HEVC_709, mp4ChipDelivery, chipMaster, encoders, FRAMES_709, h264ColorTags, hardwareEncoder, hardwareOptions, holdsQuality, nvencBusy, nvencMain10, onTheChip, prores709, proresOptions, unheld, withNvencSlot } from 'openfilm/kernel/encoders';
import { audioDirection, checkSound, COMMAND_ROOM, curvedSound, filmSound, filterScriptOption, kill as killProcess, mix, open, rangeArgument } from '../lib/shared.mjs';
import { browserBacklog, minuteFramePace } from './picture-eta.mjs';
import { draftMediaProgress, draftProgress } from './draft-progress.mjs';
import { AS_DRAWN, decoderMemory, defaultWorkers, drawingMemory, machine, memoryBack, memoryShort, moreWorkers, peakWorkerMemory } from '../lib/render.mjs';
import { diskFull, failureOf, keepRendering } from '../lib/render-retry.mjs';
import { watchWindowsMemory } from '../lib/windows-memory.mjs';
import { keepsChange, masterKeepsChange, momentsOf } from '../lib/keeps-change.mjs';
import { exactRate, ffmpegRate } from '../lib/rate.mjs';
import { isLoudness, LOUDNESS_RANGE, toLoudness } from '../lib/loudness.mjs';
import { selectionClips } from '../lib/render-ranges.mjs';
import { filmVideos } from '../lib/film-videos.mjs';
import { FILM_FILE, audioRepairOf, audioSteps, clipAudio, clipMix, clipFade, clipLevels, filmHtml, fittedFade, frameCutRate, kindOf, lutsOf, mapClipSources, pictureLutsOf, pictureRect, readFilmFile, treatOf } from '../lib/film-doc.mjs';
import { movedColor } from '../lib/color-motion.mjs';
import { curveClock } from '../lib/speed-curve.mjs';
import { layerBlocks, rowBadges, trackKind } from './track-layout.mjs';
import { recentFilm, revOf } from './film.mjs';
import { fitFades } from './ops.mjs';
import { fcpxmlDocument } from './fcpxml.mjs';
import { blenderNotes, capCutMoveNotes, cutOnlyXmlNotes, timedAudioNotes } from './i18n/export-notes.mjs';
import { cutOnlyXml } from './xmeml-cut-view.mjs';
import { RELOCATE_XML, xmemlRelocationCommand } from './xmeml-relocation.mjs';
import { otioDocument } from './otio.mjs';
import { kdenliveMixXml, canWriteKdenliveMix } from './kdenlive-edit.mjs';
import { PREPARE_KDENLIVE, kdenliveDelivery, kdenliveCut, matchesKdenliveSource } from './kdenlive-cut.mjs';
import { OPEN_IN_BLENDER, confirmBlenderMovieClocks, linkedBlenderClock, openInBlenderCommand } from './otio-blender.mjs';
import { MARKERS_FILE, readMarkers } from '../markers.mjs';
import { markHevcStraightAlpha } from './hevc-alpha.mjs';
import { containMotion, exportStem, frameSpan, NLE_FPS, nleFps, nleRate, nleShared, ownLook, ownSize, plainFootageCss, planNleTimeline, probeSource, soundStem, xmemlDocument } from './nle.mjs';
import { draftFile, draftLibrary, draftsRoot, jianyingClipLook, jianyingDraft, jianyingTimelines } from './jianying.mjs';
import { TIMELINES, TIMELINES_MAX, movedFilmText, nestedTimelines, timelineOfSrc, timelineOuter } from './timelines.mjs';
import { placeMarkers, sequenceMarkers } from './nle-markers.mjs';
import { draftAudioSliceArgs } from './draft-audio-slice.mjs';
import { draftTimedRange, prepareDraftTimedSound, writeDraftTimedFootage } from './draft-timed-footage.mjs';
import { captionsAsDrawn, jianyingCaptionFonts } from './jianying-captions.mjs';
import { freeName, isTextClipSrc, jianyingText, sampleTextPage } from './draft-texts.mjs';
import { draftPictureMotion, editorMotion } from './draft-pictures.mjs';
import { metalLayers } from '../lib/metal-layers.mjs';
import { slidesPdf, writePptx } from './slides.mjs';
import { CaptionSourceError, subtitlesForExport } from './captions.mjs';
import { coverAsFirstFrame } from './covers.mjs';
import { burned, even, frameBox, frameRatio, stageOf } from '../lib/burn.mjs';
export { frameBox, frameRatio };
import { filmSubtitleCuesInRange, filmSubtitleCuesInRanges, filmSubtitleSequence, filmSubtitleShown, filmSubtitleSrt, filmSubtitleTranscript, filmSubtitleVtt } from './film-subtitle.mjs';
import { zipFiles } from 'openfilm/kernel/server/zip';
import { zipProject } from './project-zip.mjs';
import { cloneFile, eachLimited } from 'openfilm/kernel/server/clone';
import { deferOptionalProxies } from 'openfilm/kernel/server/proxies';
import { draftCaches, openWithStills, writeNleMedia } from './nle-io.mjs';
import { inProject } from 'openfilm/kernel/server/files';
import { clipFile, filmClosure, folderView } from './closure.mjs';
import { exportedIn, isFilmRender, isProjectZip, noteExported } from './exported.mjs';
import { compoundFolder, nestedFilmSrc, srcOutOf } from './compound.mjs';
import { linkAllowed, mediaReferences, referenceSource } from 'openfilm/kernel/media-links';
import { heicPicture } from 'openfilm/kernel/heic-picture';
import { macHeic } from 'openfilm/kernel/media-kind';
import { PROJECT_PARTS, TOOL_DIR } from 'openfilm/kernel/server/projects';
import { filesOf, outerProject, projectShares } from 'openfilm/kernel/project-folder';
import { exportsRoot } from 'openfilm/kernel/locations';
import { problemsFile, recordProblem, redact } from 'openfilm/problems';
import { compactDraftPng, draftAlpha, draftCrop, draftPartPath, draftRgbProfile, draftRleProfile, finishDraftPicture, premultiplyFilter, splitDraftPng } from './draft-media.mjs';
import { draftCaptionSpan } from './draft-captions.mjs';
import { postprocessingLimit, workGate } from './work-gate.mjs';

/** The exports folder: the one chosen in Settings, else the Desktop, where a file just made is found (src/locations.mjs). */
export { diskFull, exportsRoot };

/**
 * @typedef {'h264' | 'hevc' | 'vp9' | 'prores422hq' | 'prores4444' | 'hevc_alpha' | 'png'} VideoCodec
 * @typedef {'native' | `${number}:${number}`} FrameId
 * @typedef {'standard' | 'high' | 'master'} Quality
 * @typedef {{ frame?: FrameId, fill?: 'contain' | 'cover', burnSubtitles?: boolean }} Framing
 * @typedef {Framing & { kind: 'video', codec?: VideoCodec, shortEdge?: number, scale?: number,
 *   fps?: number, quality?: Quality, hdr?: 'hlg', bitrate?: number, maxrate?: number, audio?: boolean, clip?: string, preset?: string, sidecar?: 'srt' | 'vtt' | 'txt', timecodes?: boolean, sidecarTracks?: 'visible', hardware?: boolean, encoderMode?: 'auto' | 'apple-only' | 'software', loudness?: number,
 *   samples?: number, shutter?: number, cover?: string, captions?: boolean }} VideoAsk
 * @typedef {Framing & { kind: 'gif', width?: number, fps?: number }} GifAsk
 * @typedef {{ kind: 'audio', format?: 'wav' | 'm4a' | 'mp3', mix?: boolean, stems?: boolean, loudness?: number }} AudioAsk
 * @typedef {Framing & { kind: 'stills', as?: 'files' | 'zip', format?: 'png' | 'jpg', shortEdge?: number, at?: number[] }} StillsAsk
 * @typedef {Framing & { kind: 'poster', format?: 'png' | 'jpg', shortEdge?: number, at?: number }} PosterAsk
 * @typedef {{ kind: 'subtitles', format?: 'srt' | 'vtt' | 'txt', timecodes?: boolean, sidecarTracks?: 'visible' }} SubtitlesAsk
 * @typedef {Framing & { kind: 'slides', format?: 'pptx' | 'pdf', shortEdge?: number, at?: number[] }} SlidesAsk
 * @typedef {{ kind: 'nle', format?: 'xml' | 'fcpxml' | 'otio' | 'jianying' | 'capcut', fps?: number, audio?: 'clips' | 'stems', media?: 'copy' | 'link', footage?: 'source' | 'render', draftCaptions?: 'srt', alpha?: 'auto' | 'png' | 'prores' | 'prores4444', timelines?: string[] }} NleAsk
 *   `timelines`: the ids of several of the project's timelines (the projects they are opened as), all in one editing
 *   project; else the one exported
 * @typedef {{ root: string, folder: string, name: string, chosen: boolean, text?: string }} NleTimelineAsk
 *   One of a project's timelines in an editing project of several: its folder (the project it is opened as), where that
 *   is in the main one's ('' the main one), what it is called, whether it was asked for (else it is there only as a clip
 *   of one that was), and its film as it was when asked
 * @typedef {{ kind: 'project', parts?: ProjectPart[], as?: 'zip' | 'folder' }} ProjectAsk
 * @typedef {typeof PROJECT_PARTS[number]} ProjectPart
 * @typedef {{ kind: 'media', clip: string }} MediaAsk
 * @typedef {VideoAsk | GifAsk | AudioAsk | StillsAsk | PosterAsk | SubtitlesAsk | SlidesAsk | NleAsk | ProjectAsk | MediaAsk} ExportSpec
 * @typedef {ExportSpec & { range?: [number, number], ranges?: [number, number][], label?: string, name?: string }} ExportAsk
 * @typedef {import('./film-subtitle.mjs').FilmSubtitleCue & import('./draft-captions.mjs').DraftCue} Cue
 * @typedef {import('./film-subtitle.mjs').FilmSubtitleStyle} SubtitleStyle
 * @typedef {'preparing' | 'destination' | 'audio' | 'loudness' | 'rendering' | 'encoding' | 'retrying' | 'memory' | 'muxing' | 'cover' | 'subtitles' | 'copying' | 'packaging' | 'saving' | 'checking' | 'finishing'} ExportPhase
 * @typedef {'audio' | 'loudness'} AudioPhase
 * @typedef {{ id: string, project: string, name: string, label: string, kind: ExportSpec['kind'], ask: ExportAsk, timelineCaptured?: boolean,
 *   status: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled', progress: number, phase: ExportPhase | null,
 *   phaseAt: number | null, progressAt?: number, phaseProgress: number | null, packageFile?: string, packageFolder?: string, openingFolder?: string, audioPhase: AudioPhase | null,
 *   framesDone: number, framesTotal: number, rate: number, etaMs: number | null, encoder: string | null, encoderReason?: string, composition?: string, hevcMasterDepth?: number | null,
 *   out?: string, outputs: string[], bytes: number | null, alpha: { any: boolean } | null, error?: string, cancelling?: boolean,
 *   at: number, startedAt: number | null, finishedAt: number | null, inDrafts?: boolean, draftsRefused?: string, destinationAccess?: 'denied' | 'readOnly' | 'notDirectory', diskFull?: boolean, lowMemory?: boolean, graphicsStuck?: boolean, resumable?: boolean, againAs?: string, missingProjectFiles?: string[], captionSourceFailure?: CaptionSourceError['detail'], timelineFailure?: TimelineFailure, missingAudioTrack?: MissingAudioTrack, unavailableMedia?: UnavailableMedia, probeFailure?: { kind: 'spawn' | 'exit' | 'parse', stderr?: string, stdoutTail?: string }, pageReadyFailure?: ClipPageReadyError['detail'], rendererClipFailure?: { clip: string, source: string, renderTime?: number }, pageFrameFailure?: import('../lib/host.mjs').PageFrameFailure, software?: boolean,
 *   renderWorkers?: number, postWorkers?: number, mediaStats?: Record<string, unknown>[], draftPictures?: Record<string, string> }} ExportJob
 */
/** @typedef {{ from: number, to: number, route: string, reason: string, state: string, at: number }} ChunkRouteEvent */
/** @typedef {{ render: number, attempt: number, from: number, to: number, route: string, reason: string, state: string, startMs: number, durationMs?: number }} ChunkObservation */
/** @typedef {{ renders: number, omitted: number, segments: ChunkObservation[] }} ExportRoutes */
/** @typedef {import('openfilm/kernel/seekable').MediaCopyEvent} MediaCopyEvent */
/** @typedef {{ kind: string, scope: string, state: string, startMs: number, durationMs?: number, bytes?: number }} CopyObservation */
/** @typedef {{ rows: CopyObservation[], omitted: number }} CopyLog */
/** @typedef {ReturnType<typeof watchWindowsMemory>['stats']} MemoryStats */
/** @typedef {{ failure: string, memory: boolean, browsers: number, kept: number, error: string }} Retry a render that went on after a failure (render-retry.mjs) */
/** @typedef {{ freeMemoryAtStartBytes?: number, memory?: (MemoryStats & {workers: number})[], retries?: Retry[], workerLimitUsed?: number, copies?: CopyLog, routes?: ExportRoutes, gpu?: { renderer: string, switches: string[] }, drawing?: Record<string, number> }} ExportDrawing */

/** The most the exports log (exportLog) keeps: past it, its older half goes. */
const EXPORTS_LOG_MAX = 2 << 20;
/** What of an ask the exports log says: how it was asked, nothing of the film's own. */
const ASKED = ['format', 'codec', 'quality', 'fps', 'alpha', 'footage', 'audio', 'media', 'hardware', 'encoderMode', 'samples', 'shortEdge', 'scale', 'frame', 'bitrate', 'as'];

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
    // freeGB describes physical memory. The Windows commit readings are logged per attempt.
    try { if (job.startedAt != null) budget = machine(); } catch { /* the machine unread */ }
    const routes = drawn?.routes;
    const interrupted = routes && (job.status === 'failed' || job.status === 'cancelled')
      ? { ...routes, segments: routes.segments.map(segment => segment.state === 'started'
          ? { ...segment, state: 'interrupted', terminal: job.status,
              observedMs: Math.max(0, end - (job.startedAt ?? end) - segment.startMs) } : segment) }
      : routes;
    const line = {
      t: new Date(end).toISOString(), kind: job.kind, status: job.status, seconds: Math.round((end - (job.startedAt ?? end)) / 100) / 10,
      ...(process.platform === 'darwin' || process.platform === 'win32' ? { jobId: job.id, queueMs: Math.max(0, (job.startedAt ?? end) - job.at) } : {}),
      ask: Object.fromEntries(ASKED.filter((k) => asked[k] != null).map((k) => [k, asked[k]])),
      phases: phases.map((p, i) => ({ phase: p.phase, seconds: Math.round(((phases[i + 1]?.at ?? end) - p.at) / 100) / 10 })),
      frames: job.framesTotal, encoder: job.encoder, encoderReason: job.encoderReason, composition: job.composition, bytes: job.bytes, ...(job.status === 'done' && job.hevcMasterDepth !== undefined ? { hevcMasterDepth: job.hevcMasterDepth } : {}), ...(job.renderWorkers != null ? { browsers: job.renderWorkers, postWorkers: job.postWorkers } : {}),
      ...(job.software ? { software: true } : {}), ...(job.error ? { error: redact(job.error).slice(0, 500) } : {}),
      ...(job.probeFailure ? { probeFailure: {
        kind: job.probeFailure.kind,
        stderr: redact(job.probeFailure.stderr || ''),
        stdoutTail: redact(job.probeFailure.stdoutTail || ''),
      } } : {}),
      ...(job.mediaStats?.length ? { pages: job.mediaStats } : {}),
      ...(interrupted ? { routes: interrupted } : {}),
      ...(drawn?.copies ? { mediaCopies: {
        omitted: drawn.copies.omitted,
        rows: drawn.copies.rows.map(row => row.state === 'started' ? { ...row, state: job.status === 'cancelled' ? 'cancelled' : 'interrupted',
          durationMs: Math.max(0, end - (job.startedAt ?? job.at) - row.startMs) } : row),
      } } : {}),
      ...(drawn?.workerLimitUsed != null ? { renderWorkerLimitUsed: drawn.workerLimitUsed } : {}),
      ...(drawn?.memory ? { renderMemory: drawn.memory } : {}),
      ...(drawn?.retries ? { renderRetries: drawn.retries } : {}),
      ...(drawn?.gpu ? { gpu: drawn.gpu } : {}), ...(drawn?.drawing ? { drawing: drawn.drawing } : {}),
      ...(job.startedAt != null ? { machine: { ...(drawn?.freeMemoryAtStartBytes != null ? { osFreeMemoryAtStartBytes: drawn.freeMemoryAtStartBytes } : {}), platform: process.platform, arch: process.arch, release: release(), cpu: cpus()[0]?.model ?? null, threads: availableParallelism(),
        ...(budget ? { cores: budget.cores, efficiencyCores: budget.efficiencyCores, freeGB: Math.round(budget.physical / 2 ** 27) / 8 } : {}), memoryGB: Math.round(totalmem() / 2 ** 27) / 8 } } : {}),
    };
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify(line)}\n`);
    if (statSync(file).size > EXPORTS_LOG_MAX) {
      const text = readFileSync(file, 'utf8');
      writeFileSync(file, text.slice(text.indexOf('\n', text.length / 2) + 1));
    }
  } catch { /* a log that can't be written is no export's failure */ }
}

/** @typedef {{ clip: string, source: string, requested: number, available: number }} MissingAudioTrack */
/** @typedef {{ clip: string, source: string, reason: 'location' | 'missing' | 'unreadable' | 'noAudio' | 'trimPastEnd' | 'probeStart' | 'probeParse', probeDetail?: string }} UnavailableMedia */

export class ExportError extends Error {
  /** @param {string} message @param {number} status @param {string} [code] */
  constructor(message, status = 400, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** @typedef {'noAudio' | 'outsideTimeline' | 'emptyTimeline'} TimelineFailure */
class TimelineContentError extends ExportError {
  /** @param {TimelineFailure} reason @param {string} message */
  constructor(reason, message) {
    super(message, 400, 'export-' + reason);
    this.reason = reason;
  }
}

class MissingProjectFilesError extends ExportError {
  /** @param {string[]} files */
  constructor(files) {
    super(`Could not include these timeline files in the project export. Restore or relink them and try again.\n${files.join('\n')}`, 422, 'project-media-missing');
    this.files = files;
  }
}

class MissingAudioTrackError extends ExportError {
  /** @param {MissingAudioTrack} detail */
  constructor(detail) {
    const { clip, source, requested, available } = detail;
    super(`Cannot export audio clip "${clip}" (${source}#track=${requested}): the file holds ${available} sound${available === 1 ? '' : 's'}, not a sound ${requested}.`);
    this.detail = detail;
  }
}

class NleRendererClipError extends ExportError {
  /** @param {string} message @param {{ clip: string, source: string, renderTime?: number }} detail */
  constructor(message, detail) {
    super(message);
    this.detail = detail;
  }
}

class ClipPageReadyError extends ExportError {
  /** @param {string} message @param {{ clip: string, source: string, reason?: FrameError['pageReadyReason'] }} detail */
  constructor(message, detail) {
    super(message);
    this.detail = detail;
  }
}

class UnavailableMediaError extends ExportError {
  /** @param {UnavailableMedia} detail @param {string} [message] @param {{ kind: 'spawn' | 'exit' | 'parse', stderr?: string, stdoutTail?: string }} [probeFailure] */
  constructor(detail, message, probeFailure) {
    const description = {
      location: 'the project cannot access the media at this location. Reconnect the drive or relink the media in the project.',
      missing: 'the file is missing. Restore it or relink the media in the project.',
      unreadable: 'the media could not be read. Check the file, its permissions and its format.',
      noAudio: 'an audio clip requires a source with a readable audio stream.',
      trimPastEnd: 'the trim extends past the end of the source. Adjust the trim or restore the original file.',
      probeStart: `the media probe program (ffprobe) could not be started${detail.probeDetail ? ` (${detail.probeDetail})` : ''}.`,
      probeParse: `the media information from ffprobe could not be parsed as JSON (output tail: ${detail.probeDetail || 'empty output'}). Check for security software interference.`,
    };
    super(message ?? `Cannot export clip "${detail.clip}" (${detail.source}): ${description[detail.reason]}`, 422,
      detail.reason === 'probeStart' ? 'nle-media-probe-spawn' : detail.reason === 'probeParse' ? 'nle-media-probe-parse' : 'nle-media-unavailable');
    this.detail = detail;
    if (probeFailure) this.probeFailure = probeFailure;
  }
}

/** @typedef {{ order: number, texts: Map<string, string>, asks: ExportAsk[], folder: string, selected?: Awaited<ReturnType<typeof queuedVolume>> }} ExportSubmission */
/** @typedef {{ timelines?: { id: string, path: string, folder: string, name: string }[], name?: string }} ExportTimelines */

/** A displayed revision remains exportable while the next preview loads. */
function checkRevision(/** @type {string | undefined} */ text, /** @type {string | undefined} */ rev) {
  if (rev && (text === undefined || revOf(text) !== rev)) {
    throw new ExportError('This preview version is no longer available. Refresh the preview to choose a version to export.', 409, 'export-preview-expired');
  }
  return text;
}

/** Read the submitted snapshot without holding Studio's event loop on the project disk. */
async function exportTimeline(/** @type {string} */ root, /** @type {string | undefined} */ rev, /** @type {AbortSignal} */ signal) {
  const shown = rev && recentFilm(root, rev);
  if (shown) return shown;
  const text = await readFile(join(root, FILM_FILE), { encoding: 'utf8', signal }).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  return checkRevision(text, rev);
}

/** Internal synchronous queue callers read here. Studio supplies the snapshot it already read. */
function timelineForQueue(/** @type {string} */ root, /** @type {string | undefined} */ rev = undefined, /** @type {ExportSubmission | undefined} */ submission = undefined) {
  if (submission) return submission.texts.get(root);
  const shown = rev && recentFilm(root, rev);
  if (shown) return shown;
  let text;
  try { text = readFileSync(join(root, FILM_FILE), 'utf8'); }
  catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error; }
  return checkRevision(text, rev);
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

// Avoid starting two hardware sessions every time a dialog refreshes.
// Only the availability hint is shared. Submission probes the exact settings.
/** @type {Map<'h264' | 'hevc', Promise<boolean>>} */
const appleHints = new Map();
/** @param {'h264'|'hevc'} codec @param {Set<string>} have */
function appleHint(codec, have) {
  if (!have.has(codec + '_videotoolbox') || process.platform !== 'darwin' || process.arch !== 'arm64') return false;
  const pending = appleHints.get(codec);
  if (pending) return pending;
  const trial = appleHardwareDelivery(codec, have, { w: 640, h: 360 }).then(Boolean, () => false);
  appleHints.set(codec, trial);
  void trial.then(ok => { if (!ok) appleHints.delete(codec); });
  return trial;
}

/** What the export dialog may offer: the encoders behind each choice that depends on this machine's ffmpeg. */
export async function exportCapabilities() {
  const have = await encoders();
  // The dialog can offer H.264 as soon as libx264 is known. In parallel, validate
  // the default Windows hardware path exactly once per process, before Export is
  // clicked. The actual job still checks the requested size and its hardware flag.
  if (process.platform === 'win32' && have.has('libx264')) {
    const size = { w: 640, h: 360 };
    void hardwareEncoder('h264', have, process.platform, size)
      .then(encoder => encoder ? holdsQuality(encoder, size) : false).catch(() => {});
  }
  const [h264, hevc, proresChip, appleH264, appleHevc] = await Promise.all([
    have.has('libx264') || hardwareEncoder('h264', have),
    have.has('libx265') || hardwareEncoder('hevc', have),
    hardwareEncoder('prores', have),
    appleHint('h264', have),
    appleHint('hevc', have),
  ]);
  return {
    appleHardwareOnly: Boolean(appleH264 || appleHevc),
    appleH264: Boolean(appleH264), appleHevc: Boolean(appleHevc),
    h264: Boolean(h264),
    h264VideoToolbox: process.platform === 'darwin' && have.has('h264_videotoolbox'),
    // The desktop can offer software explicitly when both paths are available in this Mac runtime.
    h264EncoderChoice: process.platform === 'darwin' && have.has('h264_videotoolbox') && have.has('libx264'),
    hevcEncoderChoice: process.platform === 'darwin' && have.has('hevc_videotoolbox') && have.has('libx265'),
    proresEncoderChoice: process.platform === 'darwin' && Boolean(proresChip) && have.has('prores_ks'),
    hevc: Boolean(hevc),
    // Only the CUDA compositor can deliver HLG. A failed NVIDIA trial must
    // not open Intel, AMD and Media Foundation sessions just to say no.
    hevcHlg: gradeDevice('h264_nvenc') === 'cuda' && have.has('hevc_nvenc')
      && await nvencMain10(),
    /* Target bitrate needs a working software encoder for fallback. */
    hevcBitrate: have.has('libx265'),
    hevcAlpha: have.has('hevc_videotoolbox'),
    vp9: have.has('libvpx-vp9'),
    prores: have.has('prores_ks') || have.has('prores_videotoolbox'),
    /* ProRes through the Mac's media engine, else ffmpeg's prores_ks: the dialog's size range differs (export-spec.ts) */
    proresChip: Boolean(proresChip),
    mp3: have.has('libmp3lame'),
  };
}

/** 剪映's or CapCut's drafts folder on this computer, or null. @param {'jianying' | 'capcut'} app */
const defaultDrafts = (app) => draftsRoot(app, { home: homedir(), localAppData: process.env.LOCALAPPDATA });
/** Which of 剪映 and CapCut are on this computer (their drafts folders are there): an editing project goes into its drafts. */
export const draftApps = () => ({ jianying: Boolean(defaultDrafts('jianying')), capcut: Boolean(defaultDrafts('capcut')) });

/* ── delivery frames (the same arithmetic as the editor's lib/film-frame.ts) ── */

const MAX_DIM = 4096;
/** The longest side a box longer than MAX_DIM is delivered at, at its own size (a wall of screens, 10800 × 1080). */
const MAX_OWN_SIDE = 16384;

/**
 * A box's size with its short side at `shortEdge` (even, no side over 4096), in the box's exact shape: a 16:9 frame
 * at 1080 is 1920 × 1080, whatever its rounded pixels around a 2:1 film. A box whose own long side is past 4096 (a
 * wall of screens at an event, #723) may go up to that side, at most 16384, never larger than it is.
 * @param {{ w: number, h: number, ratio?: number }} box @param {number} shortEdge
 */
export function dimsForShortEdge(box, shortEdge) {
  const r = box.ratio ?? box.w / Math.max(1, box.h);
  let w, h;
  if (r >= 1) { h = even(shortEdge); w = even(h * r); } else { w = even(shortEdge); h = even(w / r); }
  const long = Math.min(MAX_OWN_SIDE, Math.max(MAX_DIM, Math.floor(Math.max(box.w, box.h) / 2) * 2));
  const [mw, mh] = w >= h ? [long, MAX_DIM] : [MAX_DIM, long];
  if (w > mw || h > mh) {
    const k = Math.min(mw / w, mh / h);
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
  // Allow a pixel of rounding to even dimensions. A fixed ratio tolerance stretches
  // near-matching tall footage (e.g. 1080 × 2304 in a 1080 × 2340 frame).
  const native = frame === 'native' || Math.abs(stage.w * out.h - stage.h * out.w) <= Math.max(stage.w, stage.h);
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
  const name = exportStem(text).replace(/[. ]+$/, '') || 'OpenFilm';
  /* names Windows keeps for devices, whatever follows their first dot */
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(name) ? name.replace(/^[^.]*/, (m) => `${m} film`) : name;
};

/** A name in `dir` that is free: `name.ext`, else `name 2.ext`… */
function freeFile(/** @type {string} */ dir, /** @type {string} */ name, /** @type {string} */ ext) {
  let candidate = join(dir, `${name}${ext}`);
  for (let n = 2; lstatSync(candidate, { throwIfNoEntry: false }); n++) candidate = join(dir, `${name} ${n}${ext}`);
  return candidate;
}

/**
 * Where a file is written until it is whole: beside its name, hidden, and renamed to it once made, so a stop or a crash
 * midway never leaves a file under the export's name that looks made. It names the process writing it (`sweep`).
 * @param {string} out @param {string} id
 */
const partialOf = (out, id) => { const ext = extname(out); return join(dirname(out), `.${basename(out, ext)}.partial-${process.pid}-${id}${ext}`); };

/**
 * A finished file gets its delivery name at publication. Two desktop processes (or a file
 * placed in the destination during rendering) can take the same candidate in between.
 * @param {string} part @param {string} name @param {AbortSignal} signal @returns {Promise<string>}
 */
async function publishAvailableFile(part, name, signal) {
  const dir = dirname(part);
  const ext = extname(part);
  const another = nameRetries();
  for (;;) {
    signal.throwIfAborted();
    const out = freeFile(dir, name, ext);
    try {
      await publishFile(part, out, signal);
      return out;
    } catch (e) {
      if (!another(e)) throw e;
    }
  }
}

/** Scratch removed if it can be: what something still holds is left behind, never failing an export that is made. @param {string} path */
const tidy = (path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});

/* what an export makes on its way, each named with the process making it: a half-made file or draft beside the made
   ones, a project's export scratch, a render's parts, a seek copy being written (src/seekable.mjs) */
export const LEFT = {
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
  const abandoned = names.filter((name) => {
    const pid = Number(pattern.exec(name)?.[1]);
    return pid && pid !== process.pid && !alive(pid);
  });
  if (pattern === LEFT.output && abandoned.length) {
    try { await recoverMoviePairs(dir, names, abandoned); }
    catch { return; } // A temporarily unavailable volume can be recovered on the next export.
  }
  await Promise.all(abandoned.map(name => tidy(join(dir, name))));
}

const ALPHA_CODECS = new Set(['vp9', 'prores4444', 'hevc_alpha', 'png']);
const CODECS = ['h264', 'hevc', 'vp9', 'prores422hq', 'prores4444', 'hevc_alpha', 'png'];
/** The codecs a bitrate can be asked of (targetEncoding), and the bitrates, in bits a second. */
const TARGET_CODECS = ['h264', 'hevc', 'vp9'];
const BITRATE_RANGE = /** @type {const} */ ([100_000, 200_000_000]);
const CODEC_EXT = /** @type {Record<VideoCodec, string>} */ ({ h264: '.mp4', hevc: '.mp4', vp9: '.webm', prores422hq: '.mov', prores4444: '.mov', hevc_alpha: '.mov', png: '.zip' });
/**
 * The Mac desktop dialog asks for high explicitly. Keep the implicit default, preview
 * renders and deliveries with an audio or file-size target on their original path.
 * @param {VideoAsk} ask @param {boolean} preview
 * @param {NodeJS.Platform} [platform] @param {boolean} [desktop]
 */
export function desktopHighAac(ask, preview, platform = process.platform, desktop = !!process.env.OPENFILM_APP_LOGS) {
  return platform === 'darwin' && desktop && !preview && ask.kind === 'video' && ask.codec === 'h264'
    && ask.quality === 'high' && ask.audio !== false && ask.bitrate == null && ask.maxrate == null && ask.loudness == null;
}

const SOUND_CODECS = /** @type {Record<string, string[]>} */ ({ wav: ['-c:a', 'pcm_s16le'], m4a: ['-c:a', 'aac', '-b:a', '256k'], mp3: ['-c:a', 'libmp3lame', '-b:a', '256k'] });

/**
 * The notes.txt beside an .otio: what an OTIO importer applies, what stays in `metadata.openfilm`, and where the
 * markers went (`placed`, nle-markers.mjs placeMarkers).
 * @param {string} title @param {unknown[]} markers @param {ReturnType<typeof placeMarkers>} placed
 * @param {boolean} [blender] The macOS package includes its Finder entry for Blender.
 */
function otioNotes(title, markers, placed, blender = false) {
  return [
    'OpenTimelineIO project (.otio)', '',
    'OpenTimelineIO is an open interchange format: Kdenlive (25.04 or newer) imports it natively (File > OpenTimelineIO import), as do',
    'other NLEs and pipeline tools with the opentimelineio library.',
    'Packaged media are named by paths relative to this folder. Move the entire folder together.',
    ...(blender ? blenderNotes : []),
    'Linked original media use their existing paths. Relink those originals if you move them.',
    'The .otio records the tracks and their order (picture tracks, then sound), the cuts and gaps, each clip pointing at its own',
    'media file, and the markers \u2014 the film\u2019s own as timeline guides (the nearest Kdenlive guide colour to their own), a clip\u2019s',
    'markers on that clip.',
    'In Kdenlive 26.08.3, check the first frame of each trimmed shot after import. A shot with a nonzero source in-point can',
    'start at frame zero. The .otio keeps its requested in-point in source_range.start_time and its original media reference.',
    'A clip at another speed keeps its length and place on the timeline, and says its speed as a LinearTimeWarp; Kdenlive does not',
    'apply time effects yet, so it plays such a clip at normal speed: set its speed there (metadata.openfilm.speed has it too).',
    'What stays in metadata.openfilm, which no OTIO reader applies yet: each clip\u2019s place in the picture (motion scale and centre),',
    'its sound gain and volume keyframes, roles and source rows, the link groups, source timecodes, a track or clip being switched off,',
    'and the stage size. Kdenlive takes the picture size from a video clip. The sequence frame rate is in the timing of the tracks stack.',
    `Subtitles are the separate ${title}.srt: import it as captions.`,
    'No transitions by design: a transition would fight the handles trimmed around the clips on each side of it.',
    markers.length ? `Markers: ${placed.stack.length} on the timeline, ${placed.clips.length} on clips, ${placed.tracks.length} moved onto their track (their clip\u2019s handle was trimmed away).` : 'Markers: none in this project.',
    placed.dropped ? `${placed.dropped} clip marker(s) were dropped: they name a clip this export does not have, and there is no honest sequence position to invent for them.` : '',
    'Editor XML also carries timeline guides. OpenTimelineIO also preserves guide colors and clip markers.',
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

/**
 * A player may drop overlapping cues. Write one multiline cue for each interval in which the
 * active texts stay the same. At a shared start time, the input order is the timeline track order.
 * The draft's local SRT also carries all visible tracks in one file.
 * @param {Cue[]} cues
 */
function mergedSidecarCues(cues) {
  const ordered = [...cues].sort((a, b) => (a.captionTrack?.index ?? 0) - (b.captionTrack?.index ?? 0));
  return filmSubtitleSequence(ordered, { allTracks: true }).map(({ startMs, durMs, cues: lines }) => ({
    startMs, durMs, text: lines.map(c => c.text.trim()).join('\n'),
  }));
}

/* ── checking what was asked ────────────────────────────────────────────── */

const isNum = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v);
const between = (/** @type {unknown} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => v === undefined || (isNum(v) && /** @type {number} */ (v) >= lo && /** @type {number} */ (v) <= hi);

// An explicit mode takes precedence over the legacy hardware checkbox.
/** @param {VideoAsk} ask */
const softwareOnly = (ask) => ask.encoderMode === 'software' || (ask.encoderMode === undefined && ask.hardware === false);

/** Check what was asked: a kind Studio exports, each field what it takes. Throws an ExportError saying what is wrong. */
function checked(/** @type {ExportAsk} */ ask) {
  const kinds = ['video', 'gif', 'audio', 'stills', 'poster', 'subtitles', 'slides', 'nle', 'project', 'media'];
  if (!ask || typeof ask !== 'object' || !kinds.includes(ask.kind)) throw new ExportError(`export one of: ${kinds.join(', ')}`);
  if ('timecodes' in ask && ask.timecodes !== undefined) {
    const txt = ask.kind === 'subtitles' ? ask.format === 'txt' : ask.kind === 'video' && ask.sidecar === 'txt';
    if (!txt || typeof ask.timecodes !== 'boolean') throw new ExportError('timecodes: use true or false for a TXT transcript');
  }
  if ('sidecarTracks' in ask && ask.sidecarTracks !== undefined) {
    const timedFile = (ask.kind === 'subtitles' && ask.format !== 'txt') ||
      (ask.kind === 'video' && (ask.sidecar === 'srt' || ask.sidecar === 'vtt') && ask.codec !== 'png' && ask.clip === undefined);
    if (ask.sidecarTracks !== 'visible' || !timedFile) throw new ExportError('sidecarTracks: visible requires an SRT or VTT file');
  }
  if (ask.range !== undefined && !(Array.isArray(ask.range) && ask.range.length === 2 && isNum(ask.range[0]) && isNum(ask.range[1]) && ask.range[0] >= 0 && ask.range[1] > ask.range[0])) {
    throw new ExportError('a range is [from, to] in seconds, to after from');
  }
  if (ask.ranges !== undefined) {
    if (ask.range !== undefined || !['video', 'gif', 'audio', 'subtitles'].includes(ask.kind) || ('clip' in ask && ask.clip)) throw new ExportError('ranges: choose a whole-film video, GIF, audio or subtitle export without a single range');
    if (!Array.isArray(ask.ranges) || !ask.ranges.length || ask.ranges.length > 100 || !ask.ranges.every((r) => Array.isArray(r) && r.length === 2 && r.every(isNum) && r[0] >= 0 && r[1] > r[0])) throw new ExportError('ranges: 1 to 100 [from, to] pairs in seconds, to after from');
  }
  if (ask.label !== undefined && (typeof ask.label !== 'string' || ask.label.length > 120)) throw new ExportError('label: text, at most 120 characters');
  if (ask.name !== undefined && (typeof ask.name !== 'string' || ask.name.length > 120)) throw new ExportError('name: text, at most 120 characters');
  if ('frame' in ask && ask.frame !== undefined && ask.frame !== 'native' && frameRatio(ask.frame) == null) throw new ExportError('frame: native, or a ratio W:H from 1:10 to 10:1 (16:9, 2.39:1)');
  if ('fill' in ask && ask.fill !== undefined && ask.fill !== 'contain' && ask.fill !== 'cover') throw new ExportError('fill: contain or cover');
  if ('shortEdge' in ask && !between(ask.shortEdge, 64, MAX_DIM)) throw new ExportError(`shortEdge: 64 to ${MAX_DIM} pixels`);
  if ('burnSubtitles' in ask && ask.burnSubtitles !== undefined && typeof ask.burnSubtitles !== 'boolean') throw new ExportError('burnSubtitles: true or false');
  switch (ask.kind) {
    case 'media':
      if (typeof ask.clip !== 'string' || !ask.clip || ask.clip.length > 200) throw new ExportError(`clip: a clip id of ${FILM_FILE}`);
      if (ask.range !== undefined) throw new ExportError('media: the range comes from the clip’s source trim');
      break;
    case 'video':
      if (ask.codec !== undefined && !CODECS.includes(ask.codec)) throw new ExportError(`codec: ${CODECS.join(', ')}`);
      if (ask.encoderMode === 'apple-only' && ask.hardware === false) throw new ExportError('apple-only conflicts with hardware=false.');
      if (ask.encoderMode !== undefined && !['auto', 'apple-only', 'software'].includes(ask.encoderMode)) throw new ExportError('encoderMode: auto, apple-only or software');
      if (ask.encoderMode === 'apple-only') {
        if (!['h264', 'hevc'].includes(ask.codec ?? 'h264') || ask.hdr !== undefined) throw new ExportError('apple-only requires SDR H.264 or HEVC.');
        if (ask.maxrate !== undefined) throw new ExportError('apple-only rejects maxrate. Bitrate targets an average without a peak or file-size guarantee.');
        if (ask.cover !== undefined) throw new ExportError('apple-only cannot re-encode a cover in software.');
        if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new ExportError('apple-only requires Apple silicon and native arm64 macOS.');
      }
      if (ask.encoderMode === 'software' && ask.codec === 'hevc_alpha') throw new ExportError('Software mode does not support HEVC with alpha.');
      if (ask.hdr !== undefined && (ask.hdr !== 'hlg' || ask.codec !== 'hevc' || ask.bitrate != null || ask.quality === 'master'
        || softwareOnly(ask) || ask.cover != null || (ask.samples ?? 1) !== 1)) {
        throw new ExportError('HLG requires hardware HEVC at standard or high quality without a cover or motion blur.');
      }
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
      if (ask.sidecar !== undefined && !['srt', 'vtt', 'txt'].includes(ask.sidecar)) throw new ExportError('sidecar: srt, vtt or txt');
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
      if (ask.draftCaptions !== undefined && (ask.draftCaptions !== 'srt' || ask.format !== 'jianying')) throw new ExportError('draftCaptions: srt for a Jianying draft');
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

/** Validate the whole batch before reading any timeline or admitting a job. @param {unknown} values */
function checkedJobs(values) {
  if (!Array.isArray(values) || !values.length || values.length > 2400) throw new ExportError('jobs: a list of 1 to 2400 exports');
  return values.map((ask) => checked(/** @type {ExportAsk} */ (ask)));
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

// A volume may keep the accents or case of a file name differently from how a clip spells it.
const projectKey = (/** @type {string} */ name) => name.normalize('NFC').toLowerCase();
async function sameProjectFile(/** @type {string} */ a, /** @type {string} */ b) {
  const actual = await realpath(a).catch(() => null);
  return actual != null && actual === await realpath(b).catch(() => null);
}

/** A timeline or compound clip shares its project's files, including those it names via ../../.
 * @param {string} selected */
function projectLocation(selected) {
  const root = outerProject(selected);
  return { root, active: relative(root, join(selected, FILM_FILE)).split(sep).join('/') };
}

/**
 * The files of the project at `root` its export takes, with their names in it ('/' between folders): its work (every
 * file but those of `.openfilm/` and NOT_THE_PROJECT; a link to a file is followed, so the export has the media itself)
 * with what the plugins share of `.openfilm/` (the subtitles' style, a board), and the parts of `.openfilm/` asked. A link to a folder (a whole footage library, often) is
 * not taken whole: only the files in it the film uses (closure.mjs: a clip's file, its subtitles and transcripts, what
 * a page loads), as files at the same places, so the copy plays. Never the project's id (a copy gets its own) nor its
 * cache, nor what was exported into its folder (withoutExports). `skip`: a folder not to take (where the export is being
 * written, when it is inside).
 * @param {string} root @param {readonly ProjectPart[]} parts @param {string} [skip] @param {string} [active]
 * @returns {Promise<{ name: string, file: string, size: number }[]>}
 */
export async function projectFiles(root, parts, skip, active = FILM_FILE) {
  /** @type {{ name: string, file: string, size: number }[]} */
  const files = [];
  const state = new Set();
  /** @type {Set<string>} */
  const linked = new Set();
  const timelines = new Set([active]);
  const walk = async (/** @type {string} */ dir, /** @type {string} */ rel) => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    if (entries.some((entry) => entry.name === TOOL_DIR && entry.isDirectory())) state.add(rel);
    const names = new Set(entries.map((entry) => entry.name));
    const sorted = entries.filter((entry) => !NOT_THE_PROJECT.has(entry.name) && entry.name !== TOOL_DIR && join(dir, entry.name) !== skip
      && !isCompanion(entry.name, names))
      .sort((a, b) => a.name.localeCompare(b.name));
    // Overlap metadata reads on Windows and macOS, then visit each batch in directory order.
    const batchSize = process.platform === 'win32' ? 8 : process.platform === 'darwin' ? 12 : 1;
    for (let pos = 0; pos < sorted.length; pos += batchSize) {
      const batch = sorted.slice(pos, pos + batchSize);
      const infos = await Promise.all(batch.map((entry) => stat(join(dir, entry.name)).catch(() => null)));
      for (const [i, entry] of batch.entries()) {
        const name = rel ? `${rel}/${entry.name}` : entry.name;
        const path = join(dir, entry.name);
        const info = infos[i];
        if (info?.isDirectory() && !entry.isSymbolicLink()) await walk(path, name);
        else if (info?.isDirectory()) linked.add(name);
        else if (info?.isFile()) {
          files.push({ name, file: path, size: info.size });
          if (entry.name === FILM_FILE && rel.startsWith(`${TIMELINES}/`) && !rel.includes('/.') && rel.split('/').length === 2) {
            timelines.add(name);
          }
        }
      }
    }
  };
  await walk(root, '');
  // Include linked footage used by any timeline in the package. A subfolder with a stray film.html is not a tab.
  const references = mediaReferences(root);
  const aliases = new Set(references.filter((ref) => ref.directory).map((ref) => projectKey(ref.name)));
  if (linked.size || aliases.size) {
    const used = await filmClosure(folderView(root), timelines);
    const links = new Map([...linked].map((name) => [projectKey(name), name]));
    const copied = new Map();
    for (const [name, size] of used) {
      if (name.includes('\\') || name.split('/').some((part) => part === TOOL_DIR || NOT_THE_PROJECT.has(part))) continue;
      const local = join(root, name);
      let file = null;
      for (let slash = name.indexOf('/'); slash >= 0; slash = name.indexOf('/', slash + 1)) {
        const dir = name.slice(0, slash);
        if (linked.has(dir)) { file = local; break; }
        const key = projectKey(dir);
        const stored = links.get(key);
        if (stored && await sameProjectFile(join(root, stored), join(root, dir))) { file = local; break; }
        if (aliases.has(key)) { file = referenceSource(root, local); break; }
      }
      if (!file) continue;
      const key = projectKey(name);
      const other = copied.get(key);
      if (other && await sameProjectFile(other, file)) continue;
      copied.set(key, file);
      files.push({ name, file, size });
    }
  }
  for (const ref of references) {
    if (!ref.directory) {
      const file = referenceSource(root, join(root, ref.name));
      if (file) files.push({ name: ref.name, file, size: statSync(file).size });
    }
  }
  /* of Studio's folder, what the plugins share of it (their manifests' `shares`: the film's settings and subtitles' look,
     a board), so the copy is laid out and made as this one */
  // Keep timeline names and each film's editing state, never the child projects' ids, chats or caches.
  const shared = [...projectShares(), MARKERS_FILE, `${TOOL_DIR}/timelines.json`];
  if (state.has('')) files.push(...filesOf(root, shared));
  for (const { name } of files.filter(({ name }) => name.endsWith('/' + FILM_FILE))) {
    const folder = name.slice(0, -FILM_FILE.length - 1);
    if (!state.has(folder)) continue;
    for (const item of filesOf(join(root, folder), shared)) files.push({ ...item, name: `${folder}/${item.name}` });
  }
  for (const part of parts) await walk(join(root, TOOL_DIR, part), `${TOOL_DIR}/${part}`);
  return withoutExports(root, files, timelines);
}

/**
 * `files` without what OpenFilm exported into the project's folder (#707): each export noted there as it was written
 * (exported.mjs), and a project zip made before there was a note. An export put back on a timeline is the film's and
 * stays, and so does a film's render (exported.mjs isFilmRender), which Publish exports there for the Community to
 * play. Exported into the project, each project zip held the one before it, twice its size.
 * @param {string} root @param {{ name: string, file: string, size: number }[]} files @param {Iterable<string>} timelines
 */
async function withoutExports(root, files, timelines) {
  const noted = await exportedIn(root);
  const folders = noted.flatMap((e) => 'folder' in e ? [`${projectKey(e.path)}/`] : []);
  const sizes = new Map(noted.flatMap((e) => 'size' in e ? [[projectKey(e.path), e.size]] : []));
  const names = new Set(files.map((item) => item.name));
  /** @type {Set<{ name: string, file: string, size: number }>} */
  const exported = new Set();
  for (const item of files) {
    const key = projectKey(item.name);
    if (sizes.get(key) === item.size || folders.some((folder) => key.startsWith(folder))) {
      if (!isFilmRender(root, item.name, names)) exported.add(item);
    } else if (key.endsWith('.zip') && await isProjectZip(item.file)) exported.add(item);
  }
  if (!exported.size) return files;
  /* what the film uses not known: nothing left out, rather than a file it plays */
  const film = await filmClosure(folderView(root), timelines).catch(() => null);
  if (!film) return files;
  const used = new Set([...film.keys()].map(projectKey));
  for (const item of exported) if (used.has(projectKey(item.name))) exported.delete(item);
  return exported.size ? files.filter((item) => !exported.has(item)) : files;
}

/** Direct script loads on a page a clip uses. Ignore inert markup, inline code and pages with a different URL base.
 * @param {string} html */
function* pageScripts(html) {
  // Keep a separator so text on either side of a comment cannot become a tag.
  const tags = html.replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<(script|style|template|noscript|textarea)\b([^>]*)>[\s\S]*?<\/\1\s*>/gi, '<$1$2>');
  if (/<base\s[^>]*\bhref\s*=/i.test(tags)) return;
  for (const [, attrs] of tags.matchAll(/<script\s+([^>]*)>/gi)) {
    const values = new Map();
    for (const [, name, double, single, plain] of attrs.matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
      values.set(name.toLowerCase(), double ?? single ?? plain ?? '');
    }
    const type = values.get('type')?.trim();
    if (values.has('nomodule') || (type && !/^(module|(text|application)\/(java|ecma)script)$/i.test(type))) continue;
    const src = values.get('src')?.trim().replace(/[?#].*$/, '').replace(/&amp;/g, '&');
    if (!src || /[{}<>]/.test(src) || /^\/?__film\//.test(src)) continue;
    try { yield decodeURIComponent(src); } catch { /* not an unambiguous file name */ }
  }
}

/**
 * Check the selected timeline and the films and pages it uses, not abandoned drafts. Look up sources in the
 * package, never go looking above the project for an escaping ../../ reference.
 * @param {string} root @param {{ name: string, file: string, size: number }[]} files @param {string} active
 */
async function checkProjectMedia(root, files, active) {
  const byName = new Map(files.map((item) => [item.name, item]));
  const foldedNames = new Map(files.map((item) => [projectKey(item.name), item]));
  const missing = new Set();
  const required = async (/** @type {string} */ src, /** @type {string} */ from) => {
    if (!src || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src)) return;
    const folder = from.slice(0, Math.max(0, from.lastIndexOf('/')));
    const path = clipFile(folder ? srcOutOf(src, folder) : src);
    if (!path) { missing.add(src); return; }
    const exact = byName.get(path);
    if (exact) return exact;
    // Only accept another spelling if it resolves to the same file on the exporting machine.
    const copied = foldedNames.get(projectKey(path));
    if (copied) {
      const local = inProject(root, path);
      if (local && await sameProjectFile(local, copied.file)) return copied;
    }
    missing.add(path);
  };

  const films = new Set([active]);
  const pages = new Set();
  for (const film of films) {
    const local = byName.has(film) && inProject(root, film);
    if (!local) continue;
    const { value } = readFilmFile(await readFile(local, 'utf8'));
    for (const track of value?.tracks ?? []) {
      if (track.captions) await required(track.captions.src, film);
      for (const clip of track.clips ?? []) {
        const kind = kindOf(clip);
        if (!kind || typeof clip.src !== 'string') continue;
        const item = await required(clip.src, film);
        if (!item || kind !== 'page') continue;
        if (item.name === FILM_FILE || nestedFilmSrc(item.name)) films.add(item.name);
        else if (item.size <= (4 << 20)) pages.add(item);
      }
    }
  }
  for (const page of pages) {
    const local = inProject(root, page.name);
    if (!local) continue;
    for (const src of pageScripts(await readFile(local, 'utf8'))) await required(src, page.name);
  }
  if (missing.size) throw new MissingProjectFilesError([...missing]);
}

/**
 * How big the selected project is in its export: its work, and each part of `.openfilm/` it has (null: none), in bytes.
 * @param {string} selected @returns {Promise<{ work: number } & Record<ProjectPart, number | null>>}
 */
export async function projectSizes(selected) {
  const { root, active } = projectLocation(selected);
  /** @type {{ work: number } & Record<ProjectPart, number | null>} */
  const sizes = { work: 0, history: null, chat: null, logs: null };
  const parts = PROJECT_PARTS.filter((part) => existsSync(join(root, TOOL_DIR, part)));
  for (const part of parts) sizes[part] = 0;
  for (const file of await projectFiles(root, parts, undefined, active)) {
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
 * @param {string[]} args @param {AbortSignal} signal @param {Buffer} [input] @param {(seconds: number) => void} [onTime]
 */
function run(args, signal, input, onTime) {
  if (signal.aborted) return Promise.reject(new Error('cancelled'));
  return new Promise((done, fail) => {
    const progress = onTime ? ['-nostats', '-progress', 'pipe:1'] : [];
    const proc = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...progress, ...args], { stdio: [input ? 'pipe' : 'ignore', onTime ? 'pipe' : 'ignore', 'pipe'], windowsHide: true });
    below(proc);
    if (onTime && proc.stdout) {
      createInterface({ input: proc.stdout, crlfDelay: Infinity }).on('line', (line) => {
        const match = /^out_time_us=(\d+)$/.exec(line);
        if (match && !signal.aborted) onTime(Number(match[1]) / 1e6);
      });
    }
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

/** The captured project's edit. @param {string} [timeline] @param {Map<string, number>} [sourceStarts] */
function filmDoc(timeline, sourceStarts) {
  if (timeline === undefined) throw new ExportError(`one clip is exported from ${FILM_FILE}, and there is none`);
  const { doc, problems } = readFilmFile(timeline, sourceStarts);
  if (!doc) throw new ExportError(`${FILM_FILE} has problems: ${problems[0]}`);
  return doc;
}

/** @typedef {import('../lib/film-doc.mjs').FilmClip} FilmClip */
/** @param {Map<string, FilmClip>} clips @param {string} id */
function mediaClip(clips, id) {
  const clip = clips.get(id);
  const kind = clip && kindOf(clip);
  if (!clip || (kind !== 'video' && kind !== 'sound') || !clipFile(clip.src)) {
    throw new ExportError(`Clip "${id}" does not reference a local video or audio source.`);
  }
  return clip;
}

/** @param {string | undefined} timeline */
const mediaClipsOf = (timeline) => new Map(filmDoc(timeline).tracks.flatMap((track) =>
  track.clips.flatMap((clip) => clip.id ? [[clip.id, clip]] : [])));

/**
 * Where a clip's file is: in the project, never out of it (a film from elsewhere can name `../` sources, or bring a
 * link out of its folder, and the export would copy whatever is there). An address (`https:`) is left as it is.
 * @param {string} root @param {string} src @param {string} [clip]
 */
function clipPath(root, src, clip) {
  if (/^[a-z][a-z0-9+.-]+:/i.test(src)) return join(root, src);
  const file = inProject(root, src.replace(/^\/+/, ''));
  if (!file && clip && clipFile(src)?.startsWith('assets/')) {
    /* An allowed folder can be online while just this child is gone. Inspect only its directory entry and
       only if the same project boundary permits its parent. A dangling link itself names a location. */
    const parent = inProject(root, dirname(src));
    let missing = false;
    if (parent) {
      try { missing = !lstatSync(join(parent, basename(src)), { throwIfNoEntry: false }); }
      catch { /* unreadable parent or entry */ }
    }
    throw new UnavailableMediaError({ clip, source: src, reason: missing ? 'missing' : 'location' });
  }
  if (!file) throw new ExportError(`${src} is not a file inside the project`);
  return file;
}

/** Keep observed request failures when a render worker passes its result back to the queue.
 * @param {{ error: string, code?: string, failure: import('../lib/render-retry.mjs').Failure, pageFrameFailure?: import('../lib/host.mjs').PageFrameFailure, missingFiles?: string[], pageReadyClip?: string, pageReadyReason?: FrameError['pageReadyReason'] }} message */
function renderFailure({ error, code, failure, pageFrameFailure, missingFiles, pageReadyClip, pageReadyReason }) {
  const made = pageFrameFailure ? Object.assign(new PageFrameError(error), { pageFrameFailure })
    : pageReadyClip !== undefined || missingFiles?.length
      ? Object.assign(new FrameError(error), { missingFiles: missingFiles ?? [], pageReadyClip, pageReadyReason }) : new Error(error);
  return Object.assign(made, { failure }, code === undefined ? {} : { code });
}

/** @param {FilmClip} clip @param {FrameError} error */
function pageReadyDetail(clip, error) {
  return { clip: clip.id, source: clip.src, ...(error.pageReadyReason ? { reason: error.pageReadyReason } : {}) };
}

/** A real missing request for a single timeline source that the person linked from outside this project.
 * Inspect the local link and its recorded permission. Never open an offline target to explain an error.
 * @param {unknown} error @param {string} root @param {string | undefined} timeline @returns {Promise<UnavailableMedia | undefined>} */
async function missingLinkedVideo(error, root, timeline) {
  if (!(error instanceof FrameError) || !error.missingFiles.length || timeline === undefined) return;
  const missing = new Set(error.missingFiles);
  const matches = filmDoc(timeline).tracks.flatMap(track => track.clips).filter(row => {
    const path = clipFile(row.src);
    return kindOf(row) === 'video' && path?.startsWith('assets/') && missing.has(path);
  });
  if (matches.length !== 1) return;
  const clip = matches[0];
  const path = /** @type {string} */ (clipFile(clip.src));
  const parent = inProject(root, dirname(path));
  if (!parent || relative(root, parent).split(sep).includes('..')) return;
  const to = await readlink(join(parent, basename(path)));
  const target = resolve(parent, to);
  if (relative(root, target).split(sep)[0] === '..' && linkAllowed(target)) {
    return { clip: clip.id, source: clip.src, reason: 'location' };
  }
}

/**
 * A film of the project's, made elsewhere in it (`dir`, inside its .openfilm): `value`, its sources pointing back at the
 * project's files, written with the project's own head (its styles, fonts), whose addresses point back too.
 * @param {string} root @param {string} dir @param {import('./ops.mjs').FilmValue} value @param {string} [timeline]
 * @param {number} [privateRate] The clock of a single reverse layer, for readers of its temporary file only.
 */
async function filmElsewhere(root, dir, value, timeline = '', privateRate) {
  const up = relative(dir, root).split(sep).join('/');
  const back = (/** @type {string} */ path) => (/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(path) ? path : `${up}/${path}`);
  const urls = (/** @type {string} */ css) => css.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (_, q, /** @type {string} */ path) => `url(${q}${back(path)}${q})`);
  /* the head's addresses: a stylesheet's href, and url() in its styles (and in a clip's own) */
  const head = urls(timeline.replace(/(<link\b[^>]*\bhref\s*=\s*)(["'])([^"']*)\2/gi, (_, a, q, /** @type {string} */ path) => `${a}${q}${back(path)}${q}`));
  const moved = { ...value, tracks: value.tracks.map((t) => ({ ...t,
    ...(t.captions ? { captions: { ...t.captions, src: back(t.captions.src) } } : {}),
    clips: t.clips.map((c) => ({ ...mapClipSources(c, back), ...(typeof c.style === 'string' ? { style: urls(c.style) } : {}) })) })) };
  /* a clip drawn over whole frames can be a little shorter than in the project: its fades with it, or the film is not read */
  fitFades(moved);
  // Keep the editor's element for the first HTML response, before CSS runs. Only the
  // internal timing readers (including the timeline's unhosted fetch) need the extra precision.
  const clipView = privateRate ? filmHtml(moved, head) : undefined;
  if (privateRate) {
    const one = moved.tracks[0].clips[0];
    one.attrs = { ...one.attrs, 'data-openfilm-frame-cut': String(privateRate) };
  }
  await writeFile(join(dir, FILM_FILE), filmHtml(moved, head));
  return clipView;
}

/** Keep a static clip opacity for the target editor to apply after the clip has been rendered. */
/** @param {unknown} style */
const fullClipOpacity = (style) => `${typeof style === 'string' && style.trim() ? `${style.trim().replace(/;\s*$/, '')}; ` : ''}opacity: 1 !important;`;

/**
 * A film's captions as it draws them, for a draft whose editor draws their words itself: the caption tracks shown, in a
 * film of their own that the browser lays out (timeline.mjs captionLayouts), so that a line is broken, placed and sized
 * in the draft as it is in the film. As they are when no track's style was read.
 * @template {{ text: string, captionTrack?: { index: number }, draftLook?: import('./jianying-captions.mjs').CaptionLook }} T
 * @param {readonly T[]} cues @param {{ stage: { w: number, h: number }, tracks: readonly any[] }} doc
 * @param {{ root: string, scratch: string, markup: string, browser: import('playwright-core').Browser, signal: AbortSignal }} at
 */
async function drawnCaptions(cues, doc, { root, scratch, markup, browser, signal }) {
  const tracks = doc.tracks.flatMap((t, index) => (t.captions && !t.hidden ? [{ index, captions: t.captions }] : []));
  if (!tracks.length || !cues.some((c) => c.draftLook)) return [...cues];
  const dir = join(scratch, 'captions');
  await mkdir(dir, { recursive: true });
  await filmElsewhere(root, dir, { stage: doc.stage, tracks: tracks.map(({ captions }) => ({ clips: [], captions })) }, markup);
  signal.throwIfAborted();
  const film = await open(dir, { root, browser, signal });
  try {
    const layouts = await film.film.page.evaluate(() => /** @type {any} */ (window).__filmEditor.stage.captionLayouts());
    return captionsAsDrawn(cues, tracks.map((t) => t.index), layouts);
  } finally { await film.close(); }
}

/**
 * The film with one clip only, from its start: a temporary edit inside the project's .openfilm, whose sources point back
 * at the project's own files. `change`: fields of the clip to change (its `time`); `doc`: the edit to take it from
 * (film.html by default). `remove()` when done.
 * @param {string} root @param {string} clipId
 * @param {{ change?: Record<string, unknown>, doc?: import('../lib/film-doc.mjs').FilmDoc, timeline?: string, privateRate?: number, neutralOpacity?: boolean }} [options]
 */
async function clipFilm(root, clipId, { change = {}, timeline, doc = filmDoc(timeline), privateRate, neutralOpacity = false } = {}) {
  const track = doc.tracks.find((t) => t.clips.some((c) => c.id === clipId));
  const clip = track?.clips.find((c) => c.id === clipId);
  if (!track || !clip) throw new ExportError(`${FILM_FILE} has no clip "${clipId}"`);
  const dir = join(root, '.openfilm', 'cache', 'export', `clip-${process.pid}-${randomBytes(4).toString('hex')}`);
  await mkdir(dir, { recursive: true });
  const clipView = await filmElsewhere(root, dir, { stage: doc.stage, tracks: [{ clips: [{ ...clip, ...change,
    ...(neutralOpacity ? { style: fullClipOpacity(change.style ?? clip.style) } : {}), at: 0 }], ...(track.muted ? { muted: true } : {}) }] }, timeline, privateRate);
  return { dir, stage: doc.stage, clipView, remove: () => tidy(dir) };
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
  return JSON.stringify([row.class ?? '', lutsOf(row), treatOf(row), ownLook(row.style ?? '').filter(([key]) => !MOVES_IT.test(key)).map((d) => d.join(':')).sort()]);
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
  const plain = { ...clip, disabled: undefined, speed: 1, overrides: tweaks.length ? tweaks : undefined,
    ...(picture.alpha != null ? { style: fullClipOpacity(clip.style) } : {}) };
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

const TO_709 = 'scale=out_color_matrix=bt709:out_range=tv';
/** The browser's frames as YUV in `format` for an encoder: BT.709 limited range (swscale's own default is BT.601), said on the frames. */
const YUV_709 = (/** @type {string} */ format) => `${TO_709},format=${format},${FRAMES_709}`;

/**
 * The graphics chip's encoder to try for a codec, or null: H.264 and HEVC, as editors do (several times faster, and
 * the processor stays free for drawing the frames and for the person), and ProRes at any quality (the Mac's ProRes
 * engine is Apple's own encoder). Master goes to the chip only where its master quality was measured (chipMaster:
 * the Mac's, five times x264 slow's speed at its PSNR), and only for a film whose picture the chip keeps (render's
 * `keepsChange`); elsewhere it stays x264 and x265 at their slowest and best.
 * @param {VideoCodec} codec @param {Quality} quality @param {string} [platform]
 */
export function chipCodec(codec, quality, platform = process.platform) {
  if (codec === 'prores422hq' || codec === 'prores4444') return 'prores';
  if (codec !== 'h264' && codec !== 'hevc') return null;
  // No Windows encoder has a calibrated master preset. Avoid starting its driver and
  // trial encodes before the first software master, leaving other qualities unprobed.
  if (platform === 'win32' && quality === 'master') return null;
  return codec;
}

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
      if (hw) return { encoder: hw, format: mp4ChipDelivery(hw, bits(1.5), chip) };
      return { encoder: 'libx264', format: { video: ['-c:v', 'libx264', '-preset', quality === 'master' ? 'slow' : 'fast', '-crf', String(H264_CRF[quality]), ...BT709] } };
    case 'hevc':
      /* master in 10 bits (Main 10), as x265's is */
      if (hw) return { encoder: hw, format: { ...mp4ChipDelivery(hw, bits(0.8), chip), ...(quality === 'master' ? { pix: YUV_709('p010le') } : {}) } };
      if (have.has('libx265')) {
        /* master in 10 bits (Main 10), with finer grain-aware encoding: small changing dither must not become one
           frozen texture. It costs more time and bytes; the smaller delivery qualities keep their settings. */
        return { encoder: 'libx265', format: { video: ['-c:v', 'libx265', '-preset', quality === 'master' ? 'slow' : 'fast', '-crf', String(X265_CRF[quality]), ...(quality === 'master' ? ['-tune', 'grain'] : []), '-x265-params', 'log-level=error', '-tag:v', 'hvc1', ...BT709], tag: ['-tag:v', 'hvc1', ...HEVC_709], ...(quality === 'master' ? { pix: YUV_709('yuv420p10le') } : {}) } };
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
 * using constrained VBR on Windows hardware or a software encoder (the chip's may not: the Mac's wrote 8.6 Mb/s on a busy picture
 * asked for 3). Its peaks over a second are held to `peak` (a fifth over unless asked): a stretch that turns busy late
 * in a part otherwise takes what the quiet start left, and peaks of half again came out a tenth over the rate in all.
 * Each of render's parts is an encode held to the rate on its own, so a part is PART_SECONDS at least: shorter ones do
 * not settle (a second's parts came out a sixth over).
 * @param {VideoCodec} codec @param {number} bits a second @param {number | undefined} peak @param {Set<string>} have
 * @param {string | null} chip @param {number} fps
 */
function targetEncoding(codec, bits, peak, have, chip, fps) {
  if (chip && /^(h264|hevc)_(nvenc|qsv|amf)$/.test(chip) && chip.startsWith(codec + '_')) {
    const video = [...hardwareOptions(chip, bits, { maxrate: peak ?? bits * 1.2, gop: fps * 2 }), ...BT709];
    return { encoder: chip, format: { video, ...(codec === 'hevc' ? { tag: ['-tag:v', 'hvc1', ...HEVC_709] } : {}) } };
  }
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
  // Even at 1x, atempo overlaps audio windows and shifts transients inside an editable clip.
  if (speed === 1) return 'anull';
  const out = [];
  let s = speed;
  while (s > 2) { out.push('atempo=2'); s /= 2; }
  while (s < 0.5) { out.push('atempo=0.5'); s /= 0.5; }
  out.push(`atempo=${Number(s.toFixed(6))}`);
  return out.join(',');
}

/**
 * A source an editor can't read, made into one it can: H.264 for ordinary VP9 in drafts, otherwise ProRes 422 HQ
 * or the export's alpha codec. Sound alone becomes 48 kHz WAV (`segment`: only those source seconds, at that
 * speed, exactly `seconds` long).
 * `premultiplied`: a PNG's color multiplied by its alpha, as a 剪映 or CapCut draft's (draft-media.mjs finishDraftPicture).
 * @param {Extract<import('./nle.mjs').NleMediaJob, { kind: 'transcode' }>} make @param {string} out @param {AbortSignal} signal
 * @param {{ video?: { w: number, h: number, fps?: number }, premultiplied: boolean, onTime?: (seconds: number) => void, onEncoder: (encoder: string) => void }} options
 */
async function transcode(make, out, signal, { video, premultiplied, onTime, onEncoder }) {
  if (make.to === 'wav') {
    const seg = make.segment;
    if (seg?.curve) {
      const bent = `${out}.curve.wav`;
      try {
        await curvedSound({ ...seg, file: make.from, curve: seg.curve }, bent, signal);
        await run(['-i', bent, '-af', `apad=whole_dur=${seg.seconds},atrim=0:${seg.seconds}`, '-c:a', 'pcm_s16le', '-ar', '48000', out], signal, undefined, onTime);
      } finally { await rm(bent, { force: true }); }
      return;
    }
    /* the part is cut from the source before its speed changes, as the film's mix cuts it (after the -i, -ss and -t
       would count the seconds coming out, slowed or sped); then padded with silence or trimmed to its clip's length,
       so the file ends where its clip does */
    await run([...(seg ? ['-ss', String(seg.from), '-t', String(seg.to - seg.from)] : []), '-vn', '-i', make.from, '-map', '0:a:0',
      ...(seg ? ['-af', `${audioDirection(seg)},${tempo(seg.speed)},apad=whole_dur=${seg.seconds},atrim=0:${seg.seconds}`] : []),
      '-c:a', 'pcm_s16le', '-ar', '48000', out], signal, undefined, onTime);
    return;
  }
  const have = await encoders();
  if (make.to === 'h264') {
    // Keep the recording's size, every frame and every sound track, including unused handles.
    // The source rate sets the keyframe spacing and bitrate only. A draft may run at a different rate.
    const size = video ?? { w: 1920, h: 1080 };
    const fps = video?.fps ?? 30, gop = Math.max(1, Math.round(fps * 2));
    const bits = Math.min(120e6, Math.max(2e6, size.w * size.h * fps * BPP.high * 1.5));
    const chip = await hardwareEncoder('h264', have, process.platform, size);
    return onTheChip(chip, async (encoder, decoding) => {
      const codec = encoder
        ? ['-pix_fmt', 'nv12', ...hardwareOptions(encoder, bits, { gop, quality: await holdsQuality(encoder, size) ? 'high' : undefined })]
        : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(H264_CRF.high), '-g', String(gop), '-pix_fmt', 'yuv420p'];
      onEncoder(encoder ?? 'libx264');
      const args = [...decoding, '-i', make.from, '-map', '0:V:0', '-map', '0:a?', '-fps_mode', 'passthrough',
        ...codec, ...h264ColorTags(make.color), ...SOUND_CODECS.m4a, '-ar', '48000', out];
      await withNvencSlot(encoder, () => run(args, signal, undefined, onTime), signal);
    }, signal);
  }
  const alpha = make.to !== 'prores422hq';
  const prores = make.to === 'prores422hq' || make.to === 'prores4444';
  /* decoded on the graphics chip and, ProRes, written by the Mac's ProRes engine when it can, else by ffmpeg's own encoder */
  const chip = prores ? await hardwareEncoder('prores', have) : null;
  await onTheChip(chip, async (encoder, decoding) => {
    const own = prores ? null : encoding('png', 'master', video ?? { w: 1920, h: 1080 }, video?.fps ?? 30, have).format;
    const { video: codec, pix } = own ? { video: own.video, pix: /** @type {{ pix: string }} */ (/** @type {unknown} */ (own)).pix } : proresOptions(encoder ?? 'prores_ks', alpha);
    onEncoder(own ? 'png' : encoder ?? 'prores_ks');
    const tail = ['-map', '0:v:0', '-map', '0:a?', '-vf', own && premultiplied ? `${pix},${await premultiplyFilter()}` : pix, ...codec, '-c:a', 'pcm_s16le', '-ar', '48000', out];
    /* VP9's alpha is a side channel ffmpeg's own decoder drops: libvpx reads it */
    if (alpha) {
      try { await run(['-c:v', 'libvpx-vp9', '-i', make.from, ...tail], signal, undefined, onTime); return; } catch (e) { if (signal.aborted) throw e; }
    }
    await run([...decoding, '-i', make.from, ...tail], signal, undefined, onTime);
  }, signal);
}

const execFileP = promisify(execFile);

/**
 * An open IDAT can still contain the whole image when only the checksum is missing. Read the
 * chunk headers in windows rather than doing a separate remote read for each (often 8 KiB) IDAT.
 * @param {import('node:fs/promises').FileHandle} file @param {number} size @param {AbortSignal} signal
 */
async function suspectPngData(file, size, signal) {
  const block = Buffer.allocUnsafe(Math.min(size, 1024 * 1024));
  let at = 8;
  for (let i = 0; i < 32 && at + 8 <= size; i++) {
    signal.throwIfAborted();
    const base = at;
    const { bytesRead } = await file.read(block, 0, block.length, base);
    if (bytesRead < 8) return false;
    while (at + 8 <= base + bytesRead) {
      const pos = at - base;
      const chunk = block.toString('latin1', pos + 4, pos + 8);
      if (chunk === 'IEND') return false;
      const end = at + 8 + block.readUInt32BE(pos);
      if (end > size) return chunk === 'IDAT' && end - size > 4;
      at = end + 4;
      // The final IDAT can be intact even though the rest of the stream is missing.
      if (at === size) return chunk === 'IDAT';
    }
  }
  return false;
}

/**
 * Dimensions and IEND can survive a short image, and both the browser and ffmpeg can return pixels
 * for it. Check the row count and filter bytes of bounded, non-interlaced static PNGs once per path.
 * @param {import('node:fs/promises').FileHandle} file @param {number} size @param {AbortSignal} signal
 */
async function damagedPngRows(file, size, signal) {
  signal.throwIfAborted();
  if (size < 57 || size > 16 * 1024 * 1024) return false;
  const bytes = Buffer.allocUnsafe(size);
  if ((await file.read(bytes, 0, size, 0)).bytesRead !== size) return false;
  signal.throwIfAborted();
  if (bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a' || bytes.readUInt32BE(8) !== 13 || bytes.toString('latin1', 12, 16) !== 'IHDR') return false;
  const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20), depth = bytes[24], color = bytes[25];
  const channels = [1, 0, 3, 1, 2, 0, 4][color];
  if (!channels || !w || !h || bytes[26] || bytes[27] || bytes[28]) return false;
  if (!(color === 0 ? [1, 2, 4, 8, 16] : color === 3 ? [1, 2, 4, 8] : [8, 16]).includes(depth)) return false;
  const stride = 1 + Math.ceil(w * channels * depth / 8);
  const expected = stride * h;
  if (expected > 32 * 1024 * 1024) return false;

  const blocks = [];
  let trailer = false;
  for (let at = 33, count = 0; at + 12 <= size && count < 8192; count++) {
    const length = bytes.readUInt32BE(at), type = bytes.toString('latin1', at + 4, at + 8);
    const end = at + length + 12;
    if (end > size || type === 'acTL') return false;
    if (type === 'IDAT' && length) blocks.push(bytes.subarray(at + 8, end - 4));
    if (type === 'IEND') { trailer = !length; break; }
    at = end;
  }
  if (!trailer || !blocks.length) return false;
  const invalid = new Error('invalid PNG scanlines');
  let seen = 0;
  try {
    await pipeline(blocks, createInflate(), async (/** @type {AsyncIterable<Buffer>} */ chunks) => {
      for await (const chunk of chunks) {
        signal.throwIfAborted();
        if (seen + chunk.length > expected) throw invalid;
        for (let i = (stride - seen % stride) % stride; i < chunk.length; i += stride) {
          if (chunk[i] > 4) throw invalid;
        }
        seen += chunk.length;
      }
    }, { signal });
  } catch (error) {
    signal.throwIfAborted();
    const code = /** @type {NodeJS.ErrnoException} */ (error).code;
    return error === invalid || code === 'Z_DATA_ERROR' || code === 'Z_BUF_ERROR';
  }
  signal.throwIfAborted();
  return seen !== expected;
}

/**
 * A damaged picture can retain its dimensions. Also check incomplete trailers, which alone
 * isn't proof of damage. Some readable photos omit EOI, and other images carry metadata after the end.
 * @param {string} path @param {AbortSignal} signal
 */
async function truncatedStill(path, signal) {
  signal.throwIfAborted();
  const file = await openFile(path, 'r').catch(() => null);
  if (!file) return false;
  let png = false;
  try {
    const { size } = await file.stat();
    const b = Buffer.alloc(12);
    if (size < b.length || (await file.read(b, 0, 12, size - 12)).bytesRead !== 12) return false;
    const iend = b.readUInt32BE(0) === 0 && b.toString('latin1', 4, 8) === 'IEND';
    const eoi = b.readUInt16BE(10) === 0xffd9;
    // A PNG can have a JPEG filename or extra bytes after IEND. Check the image data itself.
    if (iend) return await damagedPngRows(file, size, signal);
    if (eoi && extname(path).toLowerCase() !== '.png') return false;
    if ((await file.read(b, 0, 8, 0)).bytesRead !== 8) return false;
    png = b.toString('hex', 0, 8) === '89504e470d0a1a0a';
    if (png) {
      if (await damagedPngRows(file, size, signal)) return true;
      if (!await suspectPngData(file, size, signal)) return false;
    } else if (eoi || b.readUInt16BE(0) !== 0xffd8) return false;
  } catch {
    signal.throwIfAborted();
    return false;
  } finally {
    await file.close();
  }
  // Confirm missing pixels with a strict decode. A timeout or an unrelated codec error is inconclusive.
  signal.throwIfAborted();
  try {
    await execFileP('ffmpeg', ['-nostdin', '-v', 'error', '-threads', '1', '-err_detect', 'explode', '-xerror',
      '-i', path, '-frames:v', '1', '-f', 'null', '-'], { signal, timeout: 5000, killSignal: 'SIGKILL', windowsHide: true });
    return false;
  } catch (error) {
    signal.throwIfAborted();
    const e = /** @type {{ code?: number | string, stderr?: string }} */ (error);
    if (typeof e.code !== 'number') return false;
    return png ? /\[png[^\]]*\] (?:chunk too big|0 bytes left)/.test(e.stderr ?? '')
      : /\[mjpeg[^\]]*\] (?:overread \d+|error y=\d+ x=\d+)/.test(e.stderr ?? '');
  }
}

/** A cancelled job must leave the queue while another job can still reuse the bounded, machine-wide capability probe.
 * @param {Set<string>} have @param {AbortSignal} signal @returns {Promise<boolean>}
 */
export function softwareHevc10ForJob(have, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    usesAppleSoftwareHevc10(have).then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** The final video stream, after the cover and other processing. An unrecognized pixel format remains unverified.
 * @param {string} file @param {AbortSignal} signal @returns {Promise<number | null>}
 */
export async function hevcMasterDepth(file, signal) {
  try {
    const { stdout } = await execFileP('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=codec_name,pix_fmt', '-of', 'json', file], { signal, timeout: 5000, killSignal: 'SIGKILL', windowsHide: true });
    const stream = parseFfprobeJson(stdout).streams?.[0];
    if (stream?.codec_name !== 'hevc') return null;
    const format = /^yuvj?(?:420|422|444)p(?:(9|10|12|14|16)(?:le|be))?$/.exec(stream.pix_fmt);
    return format ? Number(format[1] ?? 8) : null;
  } catch {
    signal.throwIfAborted();
    return null;
  }
}


/**
 * A sparse lecture or interview is decoded twice when delivering both its mix and its stems. Decode its AAC once,
 * retaining the short used windows as float PCM with their original packet timestamps. Every mix still trims, places
 * and processes the same source samples. Some AAC decoders use prior state for noise, so do not seek between cuts.
 * @param {Awaited<ReturnType<typeof filmSound>>} clips @param {AbortSignal} signal
 */
async function stemSources(clips, signal) {
  /** @type {Map<typeof clips[number], typeof clips[number]>} */
  const substitutions = new Map();
  /** @type {Map<string, typeof clips>} */
  const groups = new Map();
  for (const clip of clips) {
    const key = `${clip.stream ?? 1}\0${clip.file}`;
    const group = groups.get(key);
    if (group) group.push(clip);
    else groups.set(key, [clip]);
  }
  let scratch;
  let budget = 64 * 1024 * 1024;
  try {
    for (const group of groups.values()) {
      signal.throwIfAborted();
      if (group.length < 2 || group.length > 512 || group.some(c => c.chain?.length || c.bent)) continue;
      const windows = group.map(c => ({ from: c.from, to: c.to ?? Infinity }));
      const first = group[0], track = (first.stream ?? 1) - 1;
      const earliest = Math.min(...windows.map(c => c.from)), last = Math.max(...windows.map(c => c.to));
      if (!Number.isFinite(last)) continue;
      const used = windows.reduce((n, c) => n + c.to - c.from, 0);
      const span = last - earliest;
      const sparse = group.length <= 12 && span >= Math.max(300, 10 * used);
      // Many nearby edits late in a recording pay for dispatching its unused prefix
      // through every filter twice. Decode once, sequentially (AAC noise can depend
      // on decoder history), and keep one continuous window on the original clock.
      const dense = !sparse && process.platform === 'darwin' && group.length >= 8 && earliest >= 90
        && /\.(?:m4a|m4v|mov|mp4)$/i.test(first.file) && group.every(c => !c.reverse && (c.speed ?? 1) === 1);
      if (!sparse && !dense) continue;
      const ranges = dense ? [{ from: earliest, to: last }] : windows;
      // Allow for edge packets, the first packet and container overhead.
      const bytes = ((dense ? span : used) + ranges.length * 0.25 + 1) * 48000 * 2 * 4;
      if (bytes > budget) continue;
      try {
        const extra = dense ? ['-read_intervals', '%+#3', '-show_frames'] : [];
        const info = await execFileP('ffprobe', ['-v', 'error', '-select_streams', `a:${track}`, ...extra, '-show_entries',
          'stream=codec_name,sample_fmt,sample_rate,channels,time_base,start_time,duration_ts:format=start_time' + (dense ? ':frame=pts' : ''), '-of', 'json', first.file],
          { windowsHide: true, signal, timeout: 15_000 });
        const facts = parseFfprobeJson(info.stdout), a = facts.streams?.[0];
        if (a?.codec_name !== 'aac' || a.sample_fmt !== 'fltp' || ![1, 2].includes(a.channels)
          || Number(a.sample_rate) !== 48000 || Number(a.start_time) !== 0 || Number(facts.format?.start_time) !== 0) continue;
        if (dense) {
          // A nonzero decoded origin may require the normal AAC priming correction.
          if (a.time_base !== '1/48000' || facts.frames?.[0]?.pts !== 0 || !(a.duration_ts >= Math.round(last * 48000))) continue;
          const { bavail, bsize } = await statfs(tmpdir());
          if (bavail * bsize < budget + 512 * 1024 * 1024) continue;
        }
        scratch ??= await mkdtemp(join(tmpdir(), 'openfilm-stem-sources-'));
        const file = join(scratch, `${substitutions.size}.nut`);
        // The first packet keeps the source's time origin. Intersect full decoded packets, including the edge guards.
        const select = ranges.map(c => `lte(t,${c.to + 0.05})*gte(t+samples_n/sample_rate,${c.from - 0.05})`).join('+');
        await run([...(dense ? ['-xerror'] : []), '-vn', '-i', first.file, '-map', `0:a:${track}`, '-af',
          `atrim=end=${last + 0.05},aselect='eq(n,0)+${select}'`, '-c:a', 'pcm_f32le', '-f', 'nut',
          ...(dense ? ['-fs', String(Math.ceil(bytes))] : []), file],
          AbortSignal.any([signal, AbortSignal.timeout(Math.ceil((120 + 2 * (dense ? span : used)) * 1000))]));
        // FFmpeg can exit successfully when it reaches its file size limit.
        if (dense && (await stat(file)).size >= bytes) {
          await rm(file, { force: true });
          continue;
        }
        for (const clip of group) substitutions.set(clip, { ...clip, file, stream: 1 });
        budget -= bytes;
      } catch {
        signal.throwIfAborted();
        // A scratch volume or optional conversion can fail. The original source is still available to the mix.
      }
    }
    return { substitutions, scratch };
  } catch (error) {
    if (scratch) await tidy(scratch);
    throw error;
  }
}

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
 * A clip's sound as the film plays it, for an editor that has nothing of its own for what changes it (what it goes
 * through, `chain`; its pitch gone with its speed): the part the clip plays, at its speed, in a WAV as long as the clip.
 * Its volume and its fades are not in it: they are the editor's own there.
 * @param {{ file: string, stream?: number, from: number, to: number, speed: number, curve?: [number, number][], reverse?: boolean, preservesPitch?: false, chain?: import('../lib/film-doc.mjs').AudioStep[], joined?: readonly [number, number] }} sound
 * @param {string} dir @param {AbortSignal} signal
 */
async function changedSound(sound, dir, signal) {
  const out = join(dir, `${createHash('sha1').update(JSON.stringify(sound)).digest('hex').slice(0, 16)}.wav`);
  if (existsSync(out)) return out;
  await mkdir(dir, { recursive: true });
  const part = `${out}.part.wav`;
  try {
    const { curve, ...plain } = sound, length = (sound.to - sound.from) / sound.speed;
    const bent = curve ? { from: sound.from, to: sound.to, speed: sound.speed, curve, ...(sound.reverse ? { reverse: true } : {}), ...(sound.preservesPitch === false ? { preservesPitch: /** @type {const} */ (false) } : {}) } : null;
    await mix([{ ...plain, at: 0, volume: 1, ...(bent ? { bent, from: 0, to: length, speed: 1, reverse: undefined, preservesPitch: undefined } : {}) }], length, part, SOUND_CODECS.wav, { limit: true, signal });
    await rename(part, out);
  } finally { await rm(part, { force: true }); }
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
 * `onTemporary`: a private film began or is over (rendered, and used), which is in no list.
 * @param {{ onChange?: (job: ExportJob) => void, onTemporary?: (project: { id: string, path: string }, id: string, active: boolean) => void, captions?: (root: string, options?: { timelineOnly?: boolean, timeline?: string }) => Promise<{ cues: Cue[], style: SubtitleStyle, tracks?: boolean }>,
 *   waitForFfmpeg?: (signal: AbortSignal) => Promise<void>, probeConcurrency?: number, drafts?: (app: 'jianying' | 'capcut') => string | null }} [options]
 */
export function createExports({ onChange = () => {}, onTemporary = () => {}, captions = subtitlesForExport, drafts = defaultDrafts, waitForFfmpeg, probeConcurrency } = {}) {
  /** @type {ExportJob[]} */
  const jobs = [];
  // A requested selection preview shares the normal render slot. Its temporary movie is consumed
  // by its request and never appears in the delivery tray, completion notifications or export log.
  /** @type {WeakMap<ExportJob, (job: ExportJob) => void>} */
  const previews = new WeakMap();
  /** The private films being made or used. @type {Set<number>} */
  const temporaries = new Set();
  /** @type {WeakMap<ExportJob, () => void>} Only the current render attempt can receive a seek hint. */
  const seekHints = new WeakMap();
  const repeatSession = randomUUID();
  let received = 0;
  /** @type {Map<number, { project: string, abort: AbortController }>} requests still reading before their batch can be admitted */
  const preparing = new Map();
  /** @type {Set<Promise<void>>} At most two file reads across submissions, leaving the filesystem pool room for Studio. */
  const snapshotReads = new Set();
  /** @param {string} root @param {string | undefined} rev @param {AbortSignal} signal */
  async function readSnapshot(root, rev, signal) {
    while (snapshotReads.size >= 2) { signal.throwIfAborted(); await Promise.race(snapshotReads); }
    signal.throwIfAborted();
    const read = exportTimeline(root, rev, signal);
    const settled = read.then(() => {}, () => {});
    snapshotReads.add(settled);
    try { return await read; } finally { snapshotReads.delete(settled); }
  }
  /** @type {WeakMap<ExportJob, number>} requests keep their order even when the second project's disk answers first */
  const orderOf = new WeakMap();
  /** @type {Map<string, { root: string, folder: string, abort: AbortController, twin?: string, timeline?: string, films?: NleTimelineAsk[], media?: FilmClip }>} */
  const work = new Map();
  /** Only files observed through this queue's original open descriptor are eligible after a drive reconnects.
   * @type {Map<string, import('./export-volume.mjs').Stage>} */
  const disconnectedFiles = new Map();
  /** @param {import('./export-volume.mjs').Destination | null} destination */
  async function clearReconnected(destination) {
    if (!destination) return;
    for (const [file, proof] of disconnectedFiles) {
      if (proof.destination.dir === destination.dir && await discardStage(proof, destination).catch(() => false)) disconnectedFiles.delete(file);
    }
  }
  /** An export can finish failing after the drive has already been replaced or reconnected.
   * Recheck a registered partial against the current mount even on the immediate cleanup path.
   * @param {string} file */
  async function discardObserved(file) {
    const proof = disconnectedFiles.get(file);
    if (!proof) return false;
    const here = await externalDestination(proof.destination.dir).catch(() => null);
    if (await discardStage(proof, here).catch(() => false)) disconnectedFiles.delete(file);
    return true;
  }
  /** @type {WeakMap<ExportJob, import('./export-volume.mjs').Destination>} */
  const volumes = new WeakMap();
  /** @type {WeakMap<ExportJob, Promise<Awaited<ReturnType<typeof queuedVolume>>>>} */
  const selections = new WeakMap();
  /** @type {Map<string, import('./export-volume.mjs').DraftStage>} */
  const disconnectedDrafts = new Map();
  /** @type {WeakMap<ExportJob, () => Promise<void>>} Local edit packages published before the job settles. */
  const undoPublished = new WeakMap();
  let running = false;
  /* Studio is closing: nothing new starts (stopAll) */
  let closing = false;
  /** settles when no export is running */
  let idle = Promise.resolve();

  /** each export's phases as they came, for its line in the exports log (exportLog) @type {WeakMap<ExportJob, { phase: string, at: number }[]>} */
  const phasesOf = new WeakMap();
  /** how each export's browsers drew and what drawing took, every render of it together, for its line in the exports log @type {WeakMap<ExportJob, ExportDrawing>} */
  const drawnOf = new WeakMap();
  /** Mixed-route frame ETA is valid only for a single, uninterrupted, whole-film video render.
   * @type {WeakMap<ExportJob, ReturnType<typeof browserBacklog>>} */
  const backlogOf = new WeakMap();
  /** A worker-local operation ID pairs start and finish messages. Its public index is its position in this job.
   * @param {ExportJob} job */
  const copyObserver = (job) => {
    /** @type {Map<number, CopyObservation>} */
    const active = new Map();
    return (/** @type {MediaCopyEvent} */ e) => {
      const drawing = drawnOf.get(job) ?? {};
      const copies = drawing.copies ??= { rows: [], omitted: 0 };
      drawnOf.set(job, drawing);
      if (e.state === 'started') {
        if (copies.rows.length >= 2048) { copies.omitted++; return; }
        const row = { kind: e.kind, scope: e.scope, state: e.state, startMs: Math.max(0, e.at - (job.startedAt ?? job.at)) };
        copies.rows.push(row);
        active.set(e.id, row);
      } else {
        const row = active.get(e.id);
        if (!row) return;
        row.state = e.state;
        row.durationMs = e.durationMs;
        if (e.bytes != null) row.bytes = e.bytes;
        active.delete(e.id);
      }
    };
  };
  /** One frame interval is logged on entry and updated on completion. Keep unfinished entries after a crash.
   * Multiple page renders and encoder retries each get their own indices. Only routing facts cross the IPC boundary.
   * @param {ExportJob} job
   */
  const routeOptions = (job) => {
    if (process.platform !== 'darwin' && process.platform !== 'win32') return {};
    const drawing = drawnOf.get(job) ?? {};
    const routes = drawing.routes ??= { renders: 0, omitted: 0, segments: [] };
    drawnOf.set(job, drawing);
    const render = ++routes.renders;
    if (process.platform === 'darwin' && render === 1 && job.ask.kind === 'video' && !job.ask.range && !job.ask.ranges && !job.ask.clip) {
      backlogOf.set(job, browserBacklog(job.startedAt ?? job.at));
    } else {
      backlogOf.delete(job);
    }
    let attempt = 0;
    /** @type {Set<string>} */
    const paths = new Set();
    /** @type {Map<string, ChunkObservation>} */
    const active = new Map();
    const start = job.startedAt ?? job.at;
    return { onWorkerLimit: (/** @type {number} */ limit) => {
      const current = drawnOf.get(job) ?? drawing;
      if (Number.isSafeInteger(limit) && limit > 0) current.workerLimitUsed = Math.max(current.workerLimitUsed ?? 0, limit);
    }, onMediaCopy: copyObserver(job), onChunkRoute: (/** @type {ChunkRouteEvent | null} */ event) => {
      if (!event) {
        if (++attempt > 1) backlogOf.delete(job);
        paths.clear();
        if (job.composition) update(job, { composition: undefined });
        active.clear();
        return;
      }
      backlogOf.get(job)?.observe(event);
      const path = job.kind === 'video' && compositionName(event);
      if (path && !paths.has(path)) {
        paths.add(path);
        update(job, { composition: [...paths].join(' + ') });
      }
      const { from, to, route, reason, state, at } = event;
      const key = `${from}/${to}/${route}`;
      if (state === 'started' || state === 'reused') {
        // Cap diagnostics independently of project length and preserve the number of omitted intervals.
        if (routes.segments.length >= 2048) { routes.omitted++; return; }
        const item = { render, attempt, from, to, route, reason, state, startMs: Math.max(0, at - start) };
        routes.segments.push(item);
        if (state === 'started') active.set(key, item);
      } else {
        const item = active.get(key);
        if (item) { item.state = state; item.durationMs = Math.max(0, at - start - item.startMs); active.delete(key); }
      }
    } };
  };
  /** A render of `job` done: its browsers' way (the first said) and its drawing's times, added. @param {ExportJob} job @param {{ workerLimitUsed?: number, gpu?: ExportDrawing['gpu'], drawing?: Record<string, number> }} result */
  const noteDrawing = (job, result) => {
    const was = drawnOf.get(job) ?? {};
    /** @type {Record<string, number>} */
    const drawing = { ...was.drawing };
    for (const [k, v] of Object.entries(result?.drawing ?? {})) drawing[k] = (drawing[k] ?? 0) + v;
    drawnOf.set(job, { ...was,
      ...(result?.workerLimitUsed != null ? { workerLimitUsed: Math.max(was.workerLimitUsed ?? 0, result.workerLimitUsed) } : {}),
      gpu: was.gpu ?? result?.gpu, ...(Object.keys(drawing).length ? { drawing } : {}) });
  };
  const update = (/** @type {ExportJob} */ job, /** @type {Partial<ExportJob>} */ change) => {
    if (change.phase !== undefined && change.phase !== job.phase ||
        change.progress !== undefined && change.progress !== job.progress ||
        change.phaseProgress !== undefined && change.phaseProgress !== job.phaseProgress ||
        change.framesDone !== undefined && change.framesDone !== job.framesDone) job.progressAt = Date.now();
    if (change.phase !== undefined && change.phase !== job.phase) {
      job.phaseAt = change.phase ? Date.now() : null;
      job.phaseProgress = null;
      if (change.phase) phasesOf.set(job, [...(phasesOf.get(job) ?? []), { phase: change.phase, at: Date.now() }]);
    }
    Object.assign(job, change);
    const preview = previews.get(job);
    if (preview) preview(job);
    else onChange({ ...job, outputs: [...job.outputs] });
  };

  const phase = (/** @type {ExportJob} */ job, /** @type {ExportPhase} */ phase) => {
    if (job.phase !== phase) update(job, { phase, rate: 0, etaMs: null });
  };

  /** @param {ExportJob} job @param {string} part @param {string} name @param {AbortSignal} signal */
  const saveFile = async (job, part, name, signal) => {
    phase(job, 'saving');
    const out = await publishAvailableFile(part, name, signal);
    await tidy(part);
    return out;
  };

  /** The cues as the person's style shows them (the language picked, or both), and the style. @param {string} root */
  const subtitlesOf = async (root, timelineOnly = false, /** @type {string | undefined} */ timeline = undefined) => {
    const { cues, style } = await captions(root, { timelineOnly, timeline });
    return { cues: filmSubtitleShown(cues, style).filter((c) => c.durMs > 0 && c.text.trim()), style };
  };
  /** Standalone files and movie sidecars read the same tracks.
   * @param {string} root @param {VideoAsk | SubtitlesAsk} ask @param {string} [timeline] */
  const fileCues = async (root, ask, timeline) => {
    const merge = ask.sidecarTracks === 'visible';
    const { cues } = await subtitlesOf(root, merge, timeline);
    return merge ? mergedSidecarCues(cues) : cues;
  };
  /** The film with its subtitles burned in, or null (burn.mjs). @param {string} root @param {Framing} ask @param {boolean} [transparent] */
  const burnedOf = (root, ask, transparent = false, /** @type {string | undefined} */ timeline = undefined) =>
    burned(root, ask, (root) => captions(root, { timeline }), transparent, timeline);

  /**
   * render's frame count as the job's progress, its rate and what is left: `share` is where the frames end in the whole
   * job (an encode or a zip after them takes the rest), and they begin after the work before the first frame
   * (PREPARED). One bar from the export's start to its end, never going back: a render going on after a failure, from
   * the parts it finished, leaves it where it was (`shown` frames) until it is past that.
   * @param {ExportJob} job @param {number} share @param {number} [shown]
   */
  const frames = (job, share = 0.96, shown = 0) => {
    /* the rate from the first frame drawn on: drawing starts after the first report (a resumed render's first says
       the frames a render that stopped drew), and again after one that counts from fewer (drawn again) */
    let first = 0;
    let from = -1;
    let drawing = false;
    let told = 0;
    const pace = process.platform === 'darwin' ? minuteFramePace() : null;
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
      // Once the render has at least two rate windows, include the time per frame across all the work seen.
      // A single easy or slow shot can otherwise move the forecast by minutes while only a second has passed.
      const recentFrameMs = rate > 0 ? 1000 / rate : 0;
      const settledFrameMs = pace?.(now, done, total);
      const frameMs = now - first >= 2 * RATE_WINDOW_MS && done > from
        ? ((settledFrameMs ?? recentFrameMs) + (now - first) / (done - from)) / 2
        : recentFrameMs;
      const estimated = rate > 0 && now - first >= ETA_SETTLE_MS ? Math.round((total - done) * frameMs) : null;
      update(job, {
        phase: drawingFrames ? 'rendering' : 'encoding',
        phaseProgress: drawingFrames ? done / total : null,
        framesDone: Math.max(shown, done), framesTotal: total, rate,
        /* what is left once the rate has had a few seconds to settle (the first frames come slower: a part's first
           frames wait for its encoder and its footage to start), so the time said does not run down from twice it */
        etaMs: estimated == null ? null : (backlogOf.get(job)?.remaining(now, estimated) ?? estimated),
        progress: Math.floor((PREPARED + (Math.max(shown, done) / total) * (share - PREPARED)) * 1000) / 1000,
      });
    };
  };

  /**
   * Publish the sidecar first and its finished movie last, under one free stem. Another queue or the
   * user may have taken a name while the movie rendered. Keep the staged files until the group is placed.
   * @param {ExportJob} job @param {string} dir @param {string[]} parts @param {AbortSignal} signal
   */
  async function saveMovie(job, dir, parts, signal) {
    phase(job, 'saving');
    const name = baseName(job.name, job.ask);
    const another = nameRetries();
    for (let n = 1; ; n++) {
      signal.throwIfAborted();
      const stem = join(dir, n === 1 ? name : `${name} ${n}`);
      const outputs = parts.map((part) => stem + extname(part));
      if (outputs.some((file) => existsSync(file))) continue;
      /** @type {Array<{ file: string, proof: import('node:fs').BigIntStats }>} */
      const placed = [];
      try {
        for (let i = parts.length - 1; i >= 0; i--) {
          signal.throwIfAborted();
          const file = outputs[i];
          const proof = await publishFile(parts[i], file, signal);
          placed.push({ file, proof });
        }
        update(job, { out: outputs[0], outputs });
        return;
      } catch (e) {
        for (const { file, proof } of placed) await removePublishedFile(file, proof);
        if (!another(e)) throw e;
      }
    }
  }

  /** Keep the first and lowest memory readings for each attempt, including a failed or interrupted one.
   * @param {ExportJob} job @param {MemoryStats} stats @param {number} workers */
  const recordMemory = (job, stats, workers) => {
    const drawing = drawnOf.get(job) ?? {};
    (drawing.memory ??= []).push({ ...stats, workers });
    drawnOf.set(job, drawing);
  };

  /**
   * `attempt` over as many tries as that takes (keepRendering): each failure it goes on after noted for the exports log,
   * and said on the export while memory is waited for.
   * @template T @param {ExportJob} job @param {AbortSignal} signal @param {Parameters<typeof keepRendering<T>>[0]} attempt
   * @param {{ short?: () => boolean, plenty?: () => boolean, destination?: import('./export-volume.mjs').Destination | null }} [o] `destination`:
   *   the drive it writes to, which has to be there at each try
   */
  const lasting = (job, signal, attempt, { short, plenty, destination = null } = {}) => keepRendering((...start) => {
    if (job.phase === 'memory') phase(job, 'retrying');
    return attempt(...start);
  }, { signal, short, plenty, room: memoryBack, onRetry: async ({ error, ...why }) => {
    if (job.ask.kind === 'video' && job.ask.encoderMode === 'apple-only') throw error;
    await requireDestination(destination);
    const drawing = drawnOf.get(job) ?? {};
    drawnOf.set(job, drawing);
    const retries = drawing.retries ??= [];
    if (retries.length < 50) retries.push({ ...why, error: redact(error.message).slice(0, 300) });
    for (const segment of drawing.routes?.segments ?? []) if (segment.state === 'started') segment.state = 'interrupted';
    update(job, { phase: why.memory ? 'memory' : 'retrying', rate: 0, etaMs: null, audioPhase: null });
  } });

  /**
   * Render the film (or `target`) to `out`, with progress: each try (lasting) in a process of its own, from the parts
   * those before it finished. `share`: see frames; `destination`: the drive `out` is on.
   * @param {ExportJob} job @param {string} target @param {string} out @param {Record<string, unknown>} opts @param {AbortSignal} signal
   * @param {{ share?: number, destination?: import('./export-volume.mjs').Destination | null, prepared?: ReturnType<typeof prepareRenderWorker> }} [o]
   */
  const renderTo = async (job, target, out, opts, signal, { share = 0.96, destination = null, prepared } = {}) => {
    const range = job.ask.range ? [rangeArgument(job.ask.range)] : [];
    const reuse = (process.platform === 'darwin' || process.platform === 'win32') && process.env.OPENFILM_APP_LOGS && job.kind === 'video';
    /* a later export of the same name and settings goes on from the parts this one leaves */
    const resumes = opts.resumeAs && !previews.has(job);
    let folder = '';
    let short = () => false;
    let plenty = () => false;
    delete job.resumable;
    try {
      return await lasting(job, signal, async (start, onKept, onBrowsers) => {
        const routes = routeOptions(job);
        const memory = process.platform === 'win32' ? watchWindowsMemory() : null;
        if (memory) ({ short, plenty } = memory);
        let browsers = 0;
        const required = opts.encoderMode === 'apple-only' ? job.encoder : null;
        let switched = false;
        try {
          const result = await render([target, ...range], { ...opts, ...routes, ...(reuse ? { repeatScope: repeatSession + '/' + job.project } : {}),
            /* a look at a range, on the way to exporting it: one browser, beside the editor. A whole film made for a
               private screening is drawn as any export is */
            ...(previews.has(job) && job.ask.range ? { workers: 1 } : {}), ...(job.ask.ranges ? { ranges: job.ask.ranges } : {}), ...start, out, signal,
            onProgress: frames(job, share, job.framesDone),
            onSeekHint: (/** @type {(() => void) | null} */ send) => send ? seekHints.set(job, send) : seekHints.delete(job),
            /* the work before the first frame (opening the film, looking at how to make it): the start of the bar */
            onPrepare: (/** @type {number} */ k) => { if (!job.framesDone) update(job, { phase: 'preparing', phaseProgress: k, progress: Math.max(job.progress, Math.floor(PREPARED * k * 1000) / 1000) }); },
            onWorkerLimit: (/** @type {number} */ n) => { browsers = Math.max(browsers, n); onBrowsers(n); routes.onWorkerLimit?.(n); },
            onKept: (/** @type {number} */ kept, /** @type {string} */ where) => { folder = where; onKept(kept, where); },
            onEncoder: (/** @type {string} */ encoder) => {
              if (required && encoder !== required) switched = true;
              const changed = job.ask.kind === 'video' && encoder !== job.encoder;
              update(job, { encoder, rate: 0, etaMs: null, ...(changed ? { encoderReason: required
                ? 'Unexpected encoder change during hardware-only export.' : 'The renderer changed the encoder.' } : {}) });
            },
            onPhase: (/** @type {ExportPhase} */ step) => phase(job, step),
            onAudioPhase: (/** @type {AudioPhase | null} */ audioPhase) => update(job, { audioPhase }),
            /* drawn without a graphics chip: said on the export while it runs, slowly */
            onSoftware: () => update(job, { software: true }) }, prepared);
          if (required && (switched || result.encoder !== required)) {
            throw new ExportError('The renderer did not confirm the required VideoToolbox hardware encoder.');
          }
          if (required && result.drawing?.browserVideoToolboxPlayers) {
            update(job, { encoderReason: (job.encoderReason ?? 'Hardware encoding required.') + ' Browser reported VideoToolbox for ' +
              result.drawing.browserVideoToolboxPlayers + ' players.' });
          }
          noteDrawing(job, /** @type {any} */ (result));
          return result;
        } finally {
          memory?.stop();
          if (memory) recordMemory(job, memory.stats, browsers);
        }
      }, { short: () => short(), plenty: () => plenty(), destination });
    } catch (e) {
      if (resumes && /** @type {{ kept?: number }} */ (e)?.kept) job.resumable = true;
      throw e;
    } finally {
      /* parts no export will go on from: of one cancelled while no process drew it too */
      if (folder && (!resumes || (signal.aborted && signal.reason !== STUDIO_SHUTDOWN))) await rm(folder, { recursive: true, force: true }).catch(() => {});
    }
  };

  /** @param {ExportJob} job @param {string} root @param {string} dir @param {AbortSignal} signal @param {FilmClip} clip */
  async function exportMedia(job, root, dir, signal, clip) {
    const relative = clipFile(clip.src);
    const file = relative && inProject(root, relative);
    if (!file || !statSync(file, { throwIfNoEntry: false })?.isFile()) throw new ExportError(`Source file unavailable: ${clip.src}`);
    const sound = kindOf(clip) === 'sound';
    const from = clip.time?.[0] ?? 0;
    const to = clip.time?.[1];
    const sourceName = basename(file, extname(file));
    const name = safeName(job.ask.name || job.label || sourceName);
    const part = partialOf(join(dir, name + (sound ? '.wav' : '.mp4')), job.id);
    update(job, { out: part, outputs: [part], encoder: sound ? 'pcm_s24le' : 'libx264' });
    phase(job, 'encoding');
    // Accurate input seeking decodes only from the preceding keyframe. Only self-contained media demuxers are admitted.
    const formats = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,m4v,ogg,wav,mp3,flac,aac,aiff,caf';
    const output = sound
      ? ['-map', `0:a:${(clip.stream ?? 1) - 1}`, '-c:a', 'pcm_s24le', '-rf64', 'auto']
      : ['-map', '0:V:0', '-map', '0:a?', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-fps_mode', 'passthrough',
        '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart'];
    await run(['-abort_on', 'empty_output_stream', '-protocol_whitelist', 'file', '-format_whitelist', formats,
      ...(from > 0 ? ['-ss', String(from)] : []), '-i', file,
      ...(to == null ? [] : ['-t', (to - from).toFixed(6)]),
      ...output, '-map_metadata', '-1', '-map_chapters', '-1', part], signal);
    signal.throwIfAborted();
    const out = await saveFile(job, part, name, signal);
    update(job, { out, outputs: [out] });
  }

  /** @param {VideoAsk} ask @param {{ w: number, h: number }} stage */
  function videoSize(ask, stage) {
    const box = frameBox(stage, ask.frame ?? 'native', ask.fill ?? 'contain');
    return dimsForShortEdge(box, ask.shortEdge ?? Math.min(box.w, box.h));
  }

  /** @param {VideoAsk} ask @param {{ w: number, h: number }} size @param {AbortSignal} signal */
  async function videoEncoder(ask, size, signal) {
    const codec = ask.codec ?? 'h264';
    const have = await encoders();
    signal.throwIfAborted();
    if (ask.encoderMode === 'apple-only') {
      if (codec !== 'h264' && codec !== 'hevc') throw new ExportError('apple-only requires H.264 or HEVC.');
      const apple = await appleHardwareDelivery(codec, have, { ...size, fps: ask.fps, quality: ask.quality, bitrate: ask.bitrate });
      signal.throwIfAborted();
      if (!apple) throw new ExportError(`Hardware ${codec}_videotoolbox unavailable for this export. Software fallback is disabled.`);
      return { have, found: apple.encoder, held: !ask.bitrate, apple };
    }
    // Use the bitrate probe for constrained VBR. Keep the software fallback available.
    const software = codec === 'h264' ? 'libx264' : 'libx265';
    const chipFor = ask.bitrate && (process.platform !== 'win32' || !have.has(software)) ? null : chipCodec(codec, ask.quality ?? 'high');
    const candidate = !softwareOnly(ask) && chipFor ? await hardwareEncoder(chipFor, have, process.platform, ask.bitrate ? undefined : size) : null;
    signal.throwIfAborted();
    const found = ask.bitrate && candidate?.endsWith('_mf') ? null : candidate;
    const held = found && !ask.bitrate ? await holdsQuality(found, size) : false;
    return { have, found, held, apple: null };
  }

  // A validated film snapshot already specifies the exact encoder test size.
  // No file, page or project data goes to the idle worker before Chromium is ready.
  /** @param {ExportJob} job @param {AbortSignal} signal @param {string} [timeline] */
  function prepareWindowsVideo(job, signal, timeline) {
    const ask = job.ask;
    if (ask.kind !== 'video' || !timeline || signal.aborted || previews.has(job) || ask.clip || ask.burnSubtitles
      || ask.sidecar || softwareOnly(ask) || ask.quality === 'master' || (ask.codec && ask.codec !== 'h264' && ask.codec !== 'hevc')) return;
    const { doc, problems } = readFilmFile(timeline);
    if (!doc || problems.length) return;
    const size = videoSize(ask, doc.stage);
    const worker = prepareRenderWorker(signal, startVideoWorker);
    const encoder = videoEncoder(ask, size, signal);
    // The installer can fail or the job can be cancelled before this probe is awaited.
    encoder.catch(() => {});
    return { worker, encoder, stage: doc.stage, size };
  }

  /** @param {ExportJob} job @param {string} root @param {string} dir @param {AbortSignal} signal @param {string} [timeline]
   * @param {ReturnType<typeof prepareWindowsVideo>} [early] */
  async function exportVideo(job, root, dir, signal, timeline, early) {
    const ask = /** @type {VideoAsk & { range?: [number, number], ranges?: [number, number][] }} */ (job.ask);
    const codec = ask.codec ?? 'h264';
    const alpha = ALPHA_CODECS.has(codec);
    /** @type {Awaited<ReturnType<typeof observeStage>> | null} */
    let monitor = null;
    /** @type {{ proof?: import('./export-volume.mjs').Stage }} */
    const observed = {};
    const destination = await externalDestination(dir);
    if (destination) volumes.set(job, destination);
    await clearReconnected(destination);
    // The sidecar reads the submitted cues. Only the picture hides its caption tracks.
    // Read every requested track before rendering so missing sources fail even on a long film.
    const cues = ask.sidecar && codec !== 'png' ? await fileCues(root, ask, timeline) : [];
    const pictureTimeline = ask.captions === false && timeline !== undefined ? captionsLeftOut(timeline) : timeline;
    const clip = ask.clip ? await clipFilm(root, ask.clip, { timeline }) : null;
    const burn = clip ? null : await burnedOf(root, ask, alpha, pictureTimeline);
    const scratch = codec === 'png' || codec === 'hevc_alpha' ? await mkdtemp(join(tmpdir(), 'openfilm-export-')) : null;
    /** @type {ReturnType<typeof prepareRenderWorker>} */
    let prepared;
    try {
      const stage = early?.stage ?? clip?.stage ?? await stageOf(root, timeline);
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
        size = early?.size ?? videoSize(ask, stage);
        place = framing(stage, ask.frame ?? 'native', ask.fill ?? 'contain', size, alpha);
      }
      // These are the actual delivery pixels. A scale may otherwise change their aspect to preserve the input DAR.
      // A centre crop can remove a clip completely. Test colour visibility inside only the delivered picture.
      const scaledW = Math.max(size.w, Math.round(stage.w * place.scale)), scaledH = Math.max(size.h, Math.round(stage.h * place.scale));
      const cropW = stage.w * size.w / scaledW, cropH = stage.h * size.h / scaledH;
      const verifyDolbyPicture = { burn: !!burn, ...(place.vf.includes(',crop=') ? {
        crop: { x: (stage.w - cropW) / 2, y: (stage.h - cropH) / 2, width: cropW, height: cropH },
      } : {}) };
      const squareFrame = `${place.vf},setsar=1`;
      /* no fps asked: render's own (30) */
      const fps = ask.fps;
      const quality = ask.quality ?? 'high';
      if (early) prepared = early.worker;
      else if (process.platform === 'win32' && !previews.has(job) && !clip && !burn && !softwareOnly(ask)
        && (codec === 'h264' || codec === 'hevc')) prepared = prepareRenderWorker(signal, startVideoWorker);
      if (ask.encoderMode === 'apple-only') update(job, { encoderReason: 'Apple hardware encoding required. Native MovieReader requires hardware decoding. Browser and FFmpeg decoding unverified.' });
      const probing = early?.encoder ?? videoEncoder(ask, size, signal);
      // Load only the worker modules during the fresh VideoToolbox trial. The project
      // is sent by render() after success. Cancellation and finally discard an idle worker.
      if (ask.encoderMode === 'apple-only' && !prepared) prepared = prepareRenderWorker(signal, startVideoWorker);
      const { have, found, held: qualityHeld, apple } = await probing;
      signal.throwIfAborted();
      let held = qualityHeld;
      /* master only on a chip whose master quality was measured, held to it (encoding's rule, here too: a master on
         the processor never falls back to a chip) */
      const hw = found && (quality !== 'master' || (held && chipMaster(found))) ? found : null;
      const masterHevc = process.platform === 'darwin' && codec === 'hevc' && quality === 'master' && !ask.bitrate;
      let appleCpu = !apple && masterHevc && await softwareHevc10ForJob(have, signal);
      const softwareMaster = () => appleCpu
        ? { encoder: 'hevc_videotoolbox', format: { video: [...appleSoftwareHevc10, ...BT709], tag: ['-tag:v', 'hvc1', ...HEVC_709], pix: YUV_709('p010le') } }
        : encoding(codec, quality, size, fps ?? 30, have, null, false);
      /** @param {string | null} chip */
      const how = (chip) => {
        if (ask.hdr && chip !== 'hevc_nvenc') throw new ExportError('HEVC Main 10 HLG requires NVIDIA hardware encoding.');
        if (masterHevc && !held) chip = null;
        if (masterHevc && softwareOnly(ask) && !appleCpu && !have.has('libx265')) {
          throw new ExportError('This computer has no usable software HEVC master encoder.');
        }
        if (ask.encoderMode === 'software' && !appleCpu && (codec === 'h264' || codec === 'hevc') && !have.has(codec === 'h264' ? 'libx264' : 'libx265')) {
          throw new ExportError(`No software encoder available for ${codec}.`);
        }
        const { encoder, format } = apple ? { encoder: apple.encoder, format: { ...apple.format, ...(masterHevc ? { pix: YUV_709('p010le') } : {}) } }
          : ask.bitrate ? targetEncoding(codec, ask.bitrate, ask.maxrate, have, chip, fps ?? 30)
          : masterHevc && !chip ? softwareMaster() : encoding(codec, quality, size, fps ?? 30, have, chip, ask.hdr ? true : held);
        const pixOf = (/** @type {Record<string, unknown> & { pix?: string }} */ f) => `${squareFrame},${f.pix ?? (codec === 'h264' || codec === 'hevc' ? YUV_709('yuv420p') : codec === 'vp9' ? YUV_709('yuva420p') : 'format=yuva444p10le')}`;
        /* master on the chip: x264's or x265's master beside it, for a film whose picture the chip would not keep (a
           grain or a dither changing by a level from frame to frame, which the chip's encoder holds still: render's
           `keepsChange` tells, and encodes with this one instead) */
        const cpu = !apple && !ask.bitrate && quality === 'master' && chip && encoder === chip ? softwareMaster() : null;
        // Without x265 the usual HEVC fallback would pick the same stalled encoder again.
        // This flag propagates a repeated stall out of render. Strict jobs rethrow it below.
        const hardwareStallFallback = !!apple || encoder === chip && (chip === 'h264_videotoolbox' ||
          (process.platform === 'win32' && /_(nvenc|amf|qsv)$/.test(encoder)) ||
          (chip === 'hevc_videotoolbox' && codec === 'hevc' && quality !== 'master' && have.has('libx265')));
        /* master: frames taken as PNG and footage read from copies near the file (`fine`), so nothing on the way bands */
        return { encoder, opts: { fps, verifyDolbyPicture, hardwareStallFallback, samples: ask.samples, shutter: ask.shutter, scale: place.scale, alpha, silent: ask.audio === false || codec === 'png', ...(ask.loudness != null ? { loudness: ask.loudness } : {}), format: { ...format, pix: pixOf(format) },
          skipMissingAudio: true,
          ...(ask.encoderMode ? { encoderMode: ask.encoderMode } : {}),
          ...(softwareOnly(ask) ? { hardware: false } : {}),
          ...(ask.hdr ? { hdr: ask.hdr, hardwareStallFallback: false } : {}),
          ...(desktopHighAac(ask, previews.has(job)) ? { desktopHighAac: true } : {}),
          ...(cpu ? { keepsChange: { ...cpu.format, pix: pixOf(cpu.format) } } : {}),
          ...(quality === 'master' ? { fine: true } : {}), ...(ask.bitrate ? (apple ? { browserPartSeconds: PART_SECONDS } : { partSeconds: PART_SECONDS }) : {}),
          ...(ask.bitrate && codec === 'h264' && place.vf === `scale=${size.w}:${size.h}:flags=lanczos` ? { nativeTargetSize: size } : {}),
          ...(clip || burn ? { root } : {}), ...(clip ? {} : { timeline: pictureTimeline }) } };
      };
      let { encoder, opts } = how(hw);
      const encoderReason = apple ? (ask.bitrate ? 'Apple hardware required. Average bitrate target only. Native MovieReader requires hardware decoding. Browser and FFmpeg decoding unverified.' : 'Apple hardware encoding required. Native MovieReader requires hardware decoding. Browser and FFmpeg decoding unverified.')
        : softwareOnly(ask) ? 'Software encoding requested.'
        : process.platform === 'darwin' && ask.bitrate && /^libx26[45]$/.test(encoder) ? 'Automatic mode uses software for constrained bitrate on macOS.'
        : hw ? 'Hardware encoder selected automatically.' : 'Automatic selection for the requested format.';
      update(job, { encoder, encoderReason });
      const target = clip ? clip.dir : burn ? burn.dir : root;
      const out = freeFile(dir, baseName(job.name, ask), CODEC_EXT[codec]);
      if (codec !== 'png') {
        const part = partialOf(out, job.id);
        if (destination) monitor = await observeStage(part, destination, (proof) => { observed.proof = proof; });
        /** @type {[number, number][] | null} The ranges actually drawn, at the output's rate and within the film. */
        let selectedRanges = null;
        const renderPart = () => renderTo(job, target, part, { ...opts, stagedOutput: true, existingOutputDir: !!destination, ...(target === root ? { resumeAs: out } : {}) }, signal,
          { destination, prepared });
        update(job, { out: part, outputs: [part] });
        try {
          if (codec === 'hevc_alpha') {
            /* HEVC with alpha is encoded once, straight into its file: ffmpeg copying it (as render does, joining its
               parts and adding the sound) drops its alpha layer's parameter sets, and no Apple app opens it then. Drawn
               first as a quick PNG with its sound (the same frames, as many browsers as any render), then encoded */
            const frames = join(/** @type {string} */ (scratch), 'frames.mov');
            const rendered = await renderTo(job, target, frames, { ...opts, format: { ...QUICK_PNG, pix: `${squareFrame},format=rgba` } }, signal, { share: 0.85 });
            selectedRanges = rendered.ranges ?? null;
            update(job, { phase: 'encoding', progress: 0.86, rate: 0, etaMs: null });
            const { format } = encoding(codec, quality, size, fps ?? 30, have);
            await lasting(job, signal, () => run(['-i', frames, '-map', '0:v:0', '-map', '0:a?', '-vf', /** @type {{ pix: string }} */ (format).pix, ...format.video, '-c:a', 'copy', part], signal), { destination });
            await markHevcStraightAlpha(part);
          } else {
            /* named by the file it makes, not the partial one: an export the app quit or crashed in is resumed by the next
               (render-resume.mjs); one cancelled here leaves nothing */
            await requireDestination(destination);
            const rendered = await renderPart();
            selectedRanges = rendered.ranges ?? null;
          }
        } catch (e) {
          if (apple) {
            if (!signal.aborted && failureOf(e) === 'encoder') throw new ExportError(`Hardware ${apple.encoder} failed. Software fallback disabled. ${e instanceof Error ? e.message : String(e)}`);
            throw e;
          }
          if (ask.hdr) throw e;
          /* the graphics chip's encoder gave up partway (a driver, a size it does not take, sessions or memory it ran out
             of): the rest of this launch encodes without it, starting with this export again. One held to a quality is
             first given its bitrate, as it was before it could be held */
          // Another encoder cannot repair a full disk, short memory (it would take more) or damaged footage.
          // Keep the hardware session available for the next export.
          const gaveUp = (/** @type {unknown} */ err) => !signal.aborted && failureOf(err) === 'encoder';
          await requireDestination(destination);
          if ((!hw && !appleCpu) || !gaveUp(e)) throw e;
          const again = async (/** @type {string | null} */ chip) => {
            ({ encoder, opts } = how(chip));
            update(job, { phase: 'retrying', encoder, encoderReason: 'Retry after an encoder failure.', framesDone: 0, progress: 0, rate: 0, etaMs: null });
            await requireDestination(destination);
            const rendered = await renderPart();
            selectedRanges = rendered.ranges ?? null;
          };
          let failure = /** @type {unknown} */ (e);
          if (hw && held && !nvencBusy(hw, e) && /** @type {{ code?: string }} */ (e)?.code !== 'ENCODER_STALLED') {
            unheld(hw, size);
            held = false;
            failure = await again(hw).then(() => null, (err) => err);
            if (failure && !gaveUp(failure)) throw failure;
          }
          if (failure && hw) {
            if (!nvencBusy(hw, failure)) broken(hw, size);
            else if (process.platform === 'win32' && (codec === 'h264' || codec === 'hevc')) {
              const spare = await alternateWindowsEncoder(codec, have, size, signal);
              signal.throwIfAborted();
              if (spare) {
                held = true;
                failure = await again(spare).then(() => null, (err) => err);
                if (failure && !gaveUp(failure)) throw failure;
              }
            }
            // A hardware stall skipped the quality retry above. Try the probed CPU Main 10 session once.
            if (appleCpu && held) {
              failure = await again(null).then(() => null, (err) => err);
              if (failure && !gaveUp(failure)) throw failure;
            }
          }
          if (failure) {
            if (appleCpu && !have.has('libx265')) throw failure;
            appleCpu = false;
            await again(null);
          }
        }
        await requireDestination(destination);
        /* the film's cover as its first frame (covers.mjs), before the file is the export's */
        if (ask.cover) {
          phase(job, 'cover');
          // Preserve a healthy master through the cover overlay. Do not upconvert a movie already delivered by an
          // 8-bit fallback and then present its new container depth as a restored 10-bit master.
          /** @type {string[][]} */
          const tenBitCover = [];
          if (masterHevc && await hevcMasterDepth(part, signal) === 10) {
            if (appleCpu) tenBitCover.push([...appleSoftwareHevc10]);
            if (hw && held) tenBitCover.push(encoding(codec, quality, size, fps ?? 30, have, hw, true).format.video);
            if (have.has('libx265')) tenBitCover.push(encoding(codec, quality, size, fps ?? 30, have, null, false).format.video);
          }
          /* the whole movie encoded again: short memory or a file held is waited for, the movie there as it was drawn */
          const { cover } = ask;
          await lasting(job, signal, () => coverAsFirstFrame(root, cover, part, size, codec === 'hevc' ? 'hevc' : 'h264', { tenBitCover, signal }), { destination });
        }
        if (masterHevc) {
          update(job, { hevcMasterDepth: await hevcMasterDepth(part, signal) });
          signal.throwIfAborted();
          if (apple && job.hevcMasterDepth !== 10) throw new ExportError('VideoToolbox HEVC master requires verified 10-bit output.');
        }
        if (alpha) {
          phase(job, 'checking');
          update(job, { alpha: await alphaOf(part, codec === 'vp9') });
        }
        const parts = [part];
        /* the subtitles as a file beside it, timed to the part exported */
        if (ask.sidecar) {
          phase(job, 'subtitles');
          const selected = selectedRanges?.map(([from, to]) => /** @type {[number, number]} */ ([from * 1000, to * 1000]));
          const visible = selected ? filmSubtitleCuesInRanges(cues, selected) : cues;
          const text = ask.sidecar === 'vtt' ? filmSubtitleVtt(visible) : ask.sidecar === 'txt' ? filmSubtitleTranscript(visible, ask.timecodes) : filmSubtitleSrt(visible);
          if (text) {
            const file = `${part.slice(0, -CODEC_EXT[codec].length)}.${ask.sidecar}`;
            parts.push(file);
            update(job, { outputs: [...parts] });
            await writeFile(file, text);
          }
        }
        await requireDestination(destination);
        await saveMovie(job, dir, parts, signal);
        await requireDestination(destination);
        for (const file of parts) await tidy(file);
        return;
      }
      /* a PNG sequence: frames rendered losslessly into a .mov of PNGs, taken out as files, zipped */
      const scratchDir = /** @type {string} */ (scratch);
      const movie = join(scratchDir, 'frames.mov');
      await renderTo(job, target, movie, opts, signal, { share: 0.8 });
      const part = partialOf(out, job.id);
      update(job, { phase: 'copying', progress: 0.82, out: part, outputs: [part] });
      const stem = baseName(job.name, ask);
      await mkdir(join(scratchDir, 'png'));
      await run(['-i', movie, '-c:v', 'copy', '-f', 'image2', '-start_number', '0', join(scratchDir, 'png', '%06d.png')], signal);
      const names = (await readdir(join(scratchDir, 'png'))).sort();
      update(job, { phase: 'packaging', progress: 0.9 });
      await zipFiles(part, names.map((n) => ({ name: `${stem}_${n}`, file: join(scratchDir, 'png', n) })), signal);
      const file = await saveFile(job, part, stem, signal);
      update(job, { out: file, outputs: [file] });
    } catch (error) {
      await monitor?.close(diskFull(error));
      monitor = null;
      if (observed.proof) disconnectedFiles.set(observed.proof.file, observed.proof);
      await requireDestination(destination);
      throw error;
    } finally {
      prepared?.discard();
      await monitor?.close();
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
        format: { video: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '8', ...BT709], pix: `${place.vf},setsar=1,${TO_709},format=yuv420p` } }, signal, { share: 0.8 });
      const name = baseName(job.name, ask);
      const part = partialOf(join(dir, name + '.gif'), job.id);
      update(job, { phase: 'encoding', progress: 0.85, out: part, outputs: [part] });
      await lasting(job, signal, () => run(['-i', movie, '-filter_complex', '[0:v]split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle', '-loop', '0', part], signal));
      const out = await saveFile(job, part, name, signal);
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
    /** @type {Awaited<ReturnType<typeof stemSources>> | undefined} */
    let prepared;
    try {
      const meta = probe.film.meta;
      /* a page without a duration has no end (and no sound: a page has none) */
      const length = meta.duration ?? Infinity;
      const selected = ask.ranges?.map(([from, to]) => ({ from, to: Math.min(to, length) }));
      if ((ask.range && ask.range[0] >= length) || selected?.some((part) => part.to <= part.from)) {
        throw new TimelineContentError('outsideTimeline', 'a selected range is outside the film');
      }
      const [from, to] = selected ? [0, selected.reduce((n, part) => n + part.to - part.from, 0)] : ask.range ? [ask.range[0], Math.min(ask.range[1], length)] : [0, length];
      phase(job, 'audio');
      const allClips = await filmSound(probe, selected ? 0 : from, signal, selected ?? [{ from: 0, to: to - from }]);
      const clips = selected ? selectionClips(allClips, selected) : allClips;
      if (!clips.length) throw new TimelineContentError('noAudio', 'this film has no sound');
      /** @type {{ suffix: string, clips: typeof clips, mix?: boolean }[]} */
      const plan = [];
      /* named for what each is: the whole mix, or one stem of it */
      if (ask.mix !== false) plan.push({ suffix: ' - mix', clips, mix: true });
      if (ask.stems) {
        for (const role of STEMS) {
          const part = clips.filter((c) => (c.role ?? soundStem(relative(root, c.file).split(sep).join('/'))) === role);
          if (part.length) plan.push({ suffix: ` - ${role}`, clips: part });
        }
      }
      if (plan.length > 1 && plan[0].mix) prepared = await stemSources(clips, signal);
      const base = baseName(job.name, ask);
      /** @type {string[]} */
      const outputs = [];
      for (const [i, step] of plan.entries()) {
        if (signal.aborted) throw new Error('cancelled');
        const name = base + step.suffix;
        const part = partialOf(join(dir, `${name}.${format}`), job.id);
        outputs.push(part);
        update(job, { phase: 'audio', out: outputs[0], outputs: [...outputs], progress: Math.floor((i / plan.length) * 100) / 100 });
        /* the mix as the film's sound is delivered: brought to the loudness asked (render --loudness), or its peaks
           caught under the ceiling; a stem as it is, for mixing elsewhere */
        const substitutions = prepared?.substitutions;
        const sources = substitutions?.size ? step.clips.map(c => substitutions.get(c) ?? c) : step.clips;
        if (step.mix && ask.loudness != null) {
          const wav = `${part}.mix.wav`;
          try {
            await mix(sources, to - from, wav, ['-c:a', 'pcm_f32le'], { signal });
            phase(job, 'loudness');
            await toLoudness(wav, part, codec, { lufs: ask.loudness, signal });
          } finally { await rm(wav, { force: true }); }
        } else await mix(sources, to - from, part, codec, { limit: Boolean(step.mix), signal });
        outputs[i] = await saveFile(job, part, name, signal);
        update(job, { out: outputs[0], outputs: [...outputs] });
      }
    } finally {
      if (prepared?.scratch) await tidy(prepared.scratch);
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
    if (waitForFfmpeg && (ext === '.jpg' || filmVideos(root, FILM_FILE, { timeline, renderRanges: [] }).length)) await waitForFfmpeg(signal);
    const burn = await burnedOf(root, ask, false, timeline);
    /* footage the browser does not decode (ProRes; HEVC without a chip for it) drawn through a copy it plays: the film's
       video clips, the project's when the film is drawn inside a frame with its subtitles */
    const scope = { timeline, renderRanges: /** @type {[number, number][]} */ ([]) };
    const playable = burn ? filmVideos(root, FILM_FILE, scope) : true;
    const probe = await open(burn ? burn.dir : root, { ...scope, ...(burn ? { root } : {}), playable, pictureOnly: true })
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
          else {
            if (waitForFfmpeg) await waitForFfmpeg(signal);
            await run(['-f', 'png_pipe', '-i', '-', '-vf', place.vf, '-frames:v', '1', ...(ext === '.jpg' ? ['-q:v', '2'] : []), file], signal, png);
          }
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
        const part = partialOf(join(dir, base + '.zip'), job.id);
        update(job, { phase: 'packaging', out: part, outputs: [part] });
        await zipFiles(part, files, signal);
        const out = await saveFile(job, part, base, signal);
        update(job, { out, outputs: [out] });
      } else {
        phase(job, 'saving');
        /** @type {string[]} */
        const outputs = [];
        for (const file of files) {
          if (signal.aborted) throw new Error('cancelled');
          const name = ask.kind === 'stills' ? `${base} ${file.name.replace(/\.\w+$/, '')}` : base;
          const part = partialOf(join(dir, name + ext), job.id);
          outputs.push(part);
          update(job, { out: outputs[0], outputs: [...outputs] });
          await copyFile(file.file, part, fsConstants.COPYFILE_FICLONE);
          outputs[outputs.length - 1] = await saveFile(job, part, name, signal);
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
      const name = baseName(job.name, ask);
      const part = partialOf(join(dir, name + (pdf ? '.pdf' : '.pptx')), job.id);
      update(job, { out: part, outputs: [part] });
      if (pdf) await writeFile(part, await slidesPdf(pages));
      else await writePptx(part, pages, job.name, signal);
      const out = await saveFile(job, part, name, signal);
      update(job, { out, outputs: [out] });
    } finally {
      await tidy(scratch);
    }
  }

  /** The film's subtitles as a file. @param {ExportJob} job @param {string} root @param {string} dir @param {AbortSignal} signal @param {string} [timeline] */
  async function exportSubtitles(job, root, dir, signal, timeline) {
    phase(job, 'subtitles');
    const ask = /** @type {SubtitlesAsk & { range?: [number, number], ranges?: [number, number][] }} */ (job.ask);
    const all = await fileCues(root, ask, timeline);
    const cues = ask.ranges ? filmSubtitleCuesInRanges(all, ask.ranges.map(([from, to]) => [from * 1000, to * 1000])) : ask.range ? filmSubtitleCuesInRange(all, ask.range[0] * 1000, ask.range[1] * 1000) : all;
    const format = ask.format ?? 'srt';
    const text = format === 'vtt' ? filmSubtitleVtt(cues) : format === 'txt' ? filmSubtitleTranscript(cues, ask.timecodes) : filmSubtitleSrt(cues);
    if (!text) throw new ExportError('this film has no subtitles');
    update(job, { encoder: format });
    const name = baseName(job.name, ask);
    const part = partialOf(join(dir, `${name}.${format}`), job.id);
    update(job, { phase: 'saving', out: part, outputs: [part] });
    await writeFile(part, text, 'utf8');
    const out = await saveFile(job, part, name, signal);
    update(job, { out, outputs: [out] });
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
    const localCaptions = app === 'jianying' && ask.draftCaptions === 'srt';
    /* xmeml (Premiere Pro, DaVinci Resolve) is what is left when it is none of the others */
    const xmeml = !fcp && !app && !otio;
    /* a draft goes where its app lists its drafts, when the app is on this computer; a drafts folder that refuses the
       write (security software, or the app's own permissions on it) leaves the draft in the exports folder, said so */
    const draftsDir = app ? drafts(app) : null;
    const dir = draftsDir && await writableFolder(draftsDir) ? draftsDir : out;
    if (app) update(job, dir === draftsDir ? { inDrafts: true } : draftsDir ? { draftsRefused: draftsDir } : { inDrafts: false });
    if (app && process.platform === 'darwin' && dir === out) await prepareDestination(job, out, signal);
    else if (dir !== out) await sweep(dir, LEFT.output);
    const destination = await externalDestination(dir);
    if (destination?.volume) {
      for (const [folder, stage] of disconnectedDrafts) {
        if (stage.destination.dir === dir && stage.destination.volume === destination.volume) {
          await discardEmptyDraftStage(stage, destination);
          disconnectedDrafts.delete(folder);
        }
      }
    }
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
    const textOf = (film) => (film.text ??= timelineForQueue(film.root));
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
    const probeSignal = process.platform === 'darwin' ? signal : undefined;
    const checkedStills = new Set();
    /** @param {string} path @returns {Promise<import('./nle.mjs').SourceFacts>} */
    const readFacts = async (path) => {
      if (!existsSync(path)) return {};
      const source = await probeSource(path, app === 'jianying', probeSignal);
      // Some custom FFmpeg builds can write MOV but lack an MP4 encoder. Check only eligible recordings.
      if (app && source.draftH264 && ((source.hasAudio && !have.has('aac')) ||
        (!have.has('libx264') && !await hardwareEncoder('h264', have)))) delete source.draftH264;
      return source;
    };
    /** @param {string} path @returns {Promise<import('./nle.mjs').SourceFacts>} */
    const factsOf = (path) => {
      const known = facts.get(path);
      if (known) return known;
      const pending = readFacts(path);
      facts.set(path, pending);
      return pending;
    };
    const final = freeFile(dir, baseName(job.name, ask), '');
    const staging = join(dir, `.${basename(final)}.partial-${process.pid}-${job.id}`);
    let ownsStage = false;
    /** @type {import('./export-volume.mjs').DraftStage | null} */
    let stage = null;
    /** A probe could not identify this source. Preserve its project path and the authored clip through the tray.
     * @param {string} path @param {string} clip @param {string} source
     * @param {import('./nle.mjs').SourceFacts | null} [probed]
     */
    const unreadableSource = (path, clip, source, probed) => {
      let missing = false;
      try { missing = !statSync(path, { throwIfNoEntry: false }); } catch { /* a denied file is unreadable */ }
      const probe = missing ? undefined : probed?.probeError;
      if (probe?.kind === 'parse' || probe?.kind === 'spawn') {
        return new UnavailableMediaError({ clip, source, reason: probe.kind === 'parse' ? 'probeParse' : 'probeStart', probeDetail: probe.detail || '' }, undefined, probe);
      }
      return new UnavailableMediaError({ clip, source, reason: missing ? 'missing' : 'unreadable' }, undefined, probe);
    };
    /** @type {string[]} each timeline's scratch folder */
    const scratches = [];
    /** @type {Record<string, string>} */
    const draftPictures = {};
    /** @type {Map<string, string>} a project font the texts use, by its path: its name in the draft's media/fonts */
    const textFonts = new Map();
    const rate = nleRate(fps);
    /** @type {Buffer | null} The first selected timeline's cover, shown by Jianying before it first opens the draft. */
    let draftCover = null;
    // Launch only after validating the sources. Each timeline gets its own page and server.
    /** @type {ReturnType<typeof launch> | undefined} */
    let probeBrowser;
    /** The browser the timelines are read in, another once it has ended. @returns {ReturnType<typeof launch>} */
    const browserFor = async () => {
      const was = probeBrowser;
      if (was && !(await was.catch(() => null))?.isConnected() && probeBrowser === was) probeBrowser = undefined;
      signal.throwIfAborted();
      return probeBrowser ??= launch();
    };
    const closeProbes = () => probeBrowser?.then((browser) => browser.close()).catch(() => {});
    /* Timelines are read side by side in one browser. Once it has ended (it crashed, or took more memory than the
       computer can spare: browser-memory.mjs), what was reading in it reads again one at a time, in a new one. */
    const alone = workGate(1);
    let endedOnce = false;
    /**
     * `read` in that browser, over as many tries as the drawing gets (lasting): a browser that ends does not end the export.
     * @template T @param {(browser: import('playwright-core').Browser, tries: number) => Promise<T>} read
     * @returns {Promise<T>}
     */
    const inProbe = (read) => {
      let tries = 0;
      return lasting(job, signal, async () => {
        tries++;
        const release = endedOnce ? await alone(signal) : null;
        try {
          const browser = await browserFor();
          signal.throwIfAborted();
          phase(job, 'preparing');
          try { return await read(browser, tries); }
          catch (error) {
            if (signal.aborted) throw error;
            /* why it ended, not what was being asked of it then ("page.evaluate: Target page … has been closed") */
            const gone = !browser.isConnected() || /(?:has been|target) closed/i.test(error instanceof Error ? error.message : '');
            const why = memoryError(browser) ?? (gone ? new Error('the browser drawing the page closed', { cause: error }) : error);
            if (failureOf(why) === 'passing') endedOnce = true;
            throw why;
          }
        } finally { release?.(); }
      });
    };
    /**
     * A timeline read as the browser plays it (its clips' times, looks and sounds), from its own project's folder.
     * @param {NleTimelineAsk} film @param {(fraction: number) => void} preparing
     */
    const readNle = async (film, preparing) => {
      signal.throwIfAborted();
      const root = film.root;
      const timeline = several ? textOf(film) : film.text;
      /* the edit with every track shown: a hidden track comes over disabled, one click from back on, so it is drawn too */
      const sourceStarts = process.platform === 'darwin' && app === 'jianying' && ask.footage === 'render' && ask.media !== 'link' ? new Map() : undefined;
      const doc = timeline !== undefined ? filmDoc(timeline, sourceStarts)
        : { stage: await stageOf(root), tracks: [{ clips: [{ src: 'index.html', id: title }] }] };
      const markup = timeline ?? '';
      /* a source out of the project fails the export before anything is drawn */
      const stills = new Set();
      for (const track of doc.tracks) for (const row of track.clips) {
        const path = clipPath(root, row.src, row.id);
        if (process.platform === 'win32' && kindOf(row) === 'still') stills.add(path);
      }
      const media = doc.tracks.flatMap((track) => track.clips).filter((row) => kindOf(row) === 'sound' || kindOf(row) === 'video');
      for (let i = 0; i < media.length; i += 4) {
        signal.throwIfAborted();
        const batch = media.slice(i, i + 4).map((row) => ({ row, path: clipPath(root, row.src) }));
        const sources = await Promise.all(batch.map(({ path }) => factsOf(path)));
        probeSignal?.throwIfAborted();
        for (const [index, { row, path }] of batch.entries()) {
          const source = sources[index];
          if (source.hasAudio === undefined) throw unreadableSource(path, row.id, row.src, source);
          if (kindOf(row) === 'sound' && !source.hasAudio) throw new UnavailableMediaError({ clip: row.id, source: row.src, reason: 'noAudio' });
          /* another of its file's sounds than the first (film.html's #track=): one the file holds */
          const stream = /** @type {{ stream?: number }} */ (row).stream ?? 1;
          const held = source.sounds ?? (source.hasAudio ? 1 : 0);
          if (stream > 1 && stream > held) throw new MissingAudioTrackError({ clip: row.id, source: row.src, requested: stream, available: held });
        }
      }
      preparing(0.25);
      const { cues: written, style: shown } = await subtitlesOf(root, true, timeline).catch((error) => {
        if (fcp || app || error instanceof CaptionSourceError) throw error;
        return { cues: [], style: null };
      });
      const markers = otio || xmeml ? await readMarkers(root) : [];
      const scratch = join(root, '.openfilm', 'cache', 'export', `nle-${process.pid}-${randomBytes(4).toString('hex')}`);
      scratches.push(scratch);
      await mkdir(scratch, { recursive: true });
      await filmElsewhere(root, scratch, { stage: doc.stage, tracks: doc.tracks.map((t) => ({ clips: t.clips })) }, markup);
      const cues = app && !localCaptions ? await inProbe((browser) => drawnCaptions(written, doc, { root, scratch, markup, browser, signal })) : written;
      const fonts = app && !localCaptions ? await jianyingCaptionFonts(cues) : new Map();
      /** @type {Map<string, { look: import('./draft-texts.mjs').TextLook | { reason: string }, seconds: number[] }>} */
      const textLooks = new Map();
      /** @type {Map<string, import('./nle.mjs').DraftMotion | { reason: string }>} footage and stills as the draft's editor moves them */
      const pictureMotions = new Map();
      /** @type {{ id: string, at: number, end: number, from: number, to: number, speed: number, native: number | null, w: number | null, h: number | null,
       * brokenImage: boolean, hasEffect: boolean, draftStyle: import('./jianying.mjs').DraftStyle | null, plainSurface: boolean, fit: string | null, position: string | null, animationTiming?: { durations: number[], delays: number[] } }[]} */
      let loaded = [];
      /** @type {Map<string, import('./nle.mjs').DraftClipLook | undefined>} */
      const draftLooks = new Map();
      /** The motion probe and the timeline must agree on which controls the editor can place itself.
       * @param {import('../lib/film-doc.mjs').FilmClip} row @param {(typeof loaded)[number]} c
       * @param {string} kind @param {import('./nle.mjs').SourceFacts | null} f
       * @returns {import('./nle.mjs').DraftClipLook | undefined} */
      const draftLookFor = (row, c, kind, f) => {
        if (app !== 'jianying' || kind !== 'video' || !f?.w || !f.h || clipFade(row)) return;
        if (draftLooks.has(row.id)) return draftLooks.get(row.id);
        const rect = pictureRect(kind, { w: f.w, h: f.h }, doc.stage, row.box);
        const maskFits = Math.abs(rect.w / rect.h - f.w / f.h) < 1e-6;
        // Cover the entire stage so the picture also hides ancestor backgrounds outside its own CSS box.
        const plain = ask.footage !== 'render' && f.alpha === false && c.plainSurface
          && rect.r === 0 && rect.x === 0 && rect.y === 0 && rect.w === doc.stage.w && rect.h === doc.stage.h
          && (c.fit === 'cover' || maskFits) && plainFootageCss(markup, row);
        const look = plain ? { opacity: 1, rotation: 0, exactPixels: true }
          : row.class ? undefined : jianyingClipLook(row.style ?? '', c.draftStyle, rect.r, maskFits);
        draftLooks.set(row.id, look);
        return look;
      };
      /** @type {Map<string, number>} how often the browser ended while it read a clip */
      const ends = new Map();
      /** the clip being read for a draft */
      let reading = '';
      /* A clip the browser ended on twice, or any not read yet at the last try, is drawn as every page is: that is done
         in browsers of its own, a part at a time, and goes on from what it finished. The last: render-retry.mjs TRIES. */
      const LAST_TRY = 4;
      const leftToDraw = (/** @type {string} */ id, /** @type {number} */ tries) => tries >= LAST_TRY || (ends.get(id) ?? 0) >= 2;
      const NOT_READ = 'the browser ended while it was read';
      const { byId, nestedSounds, probeUrl, served, browserVersion } = await inProbe(async (browser, tries) => {
        /* footage the browser does not decode (ProRes; HEVC without a chip for it) is looked at through the copy a video
           export plays (`playable`): its picture is sought frame by frame below. Read as it was, the draft failed where the
           video export of the same film worked (a person on Windows, 2026-12-09: "this browser can't play its video") */
        // FilmPage bounds navigation and stalled loading at 60 s. A long playable copy can legitimately take longer.
        const opening = open(scratch, { root, browser, playable: true, signal }).catch(async (error) => {
          if (!(error instanceof FrameError)) throw error;
          if (error.trimPastEndClip !== undefined) {
            // Use the original source name. The playback probe opened the clip from a temporary film.
            const failed = doc.tracks.flatMap((t) => t.clips).find((row) => row.id === error.trimPastEndClip);
            if (failed && (kindOf(failed) === 'video' || kindOf(failed) === 'sound')) {
              throw new UnavailableMediaError({ clip: failed.id, source: failed.src, reason: 'trimPastEnd' });
            }
          }
          if (error.pageReadyClip !== undefined) {
            const failed = doc.tracks.flatMap((t) => t.clips).find((row) => row.id === error.pageReadyClip);
            if (failed && kindOf(failed) === 'page') throw new ClipPageReadyError(error.message, pageReadyDetail(failed, error));
            // Resolve the original project name by clip id. The temporary film uses a different relative path.
            if (failed && kindOf(failed) === 'still' && macHeic(failed.src)) {
              const source = clipFile(failed.src);
              if (source) throw new UnavailableMediaError({ clip: failed.id, source, reason: 'unreadable' }, 'Cannot export clip: the HEIC picture could not be decoded.');
            }
          }
          if (!error.missingFiles.length) throw error;
          // Only attribute a missing dependency to a clip when the failed request is for the clip itself.
          const missing = new Set(error.missingFiles);
          const folder = relative(outerProject(root), root).split(sep).join('/');
          for (const track of doc.tracks) for (const row of track.clips) {
            const kind = kindOf(row);
            if (kind !== 'page' && kind !== 'still') continue;
            const source = clipFile(folder ? srcOutOf(row.src, folder) : row.src);
            if (!source || !missing.has(source)) continue;
            const path = clipPath(root, row.src, row.id);
            try { await stat(path); }
            catch (err) {
              const code = /** @type {NodeJS.ErrnoException} */ (err).code;
              if (code === 'ENOENT' || code === 'ENOTDIR') throw new UnavailableMediaError({ clip: row.id, source: row.src, reason: 'missing' });
              if (code === 'EACCES' || code === 'EPERM') throw new UnavailableMediaError({ clip: row.id, source: row.src, reason: 'unreadable' });
            }
          }
          throw error;
        });
        const probe = await openWithStills(opening, stills, factsOf, signal);
        try {
          const browserVersion = probe.browser.version();
          const selectorFilters = Boolean(app && (/<(?:link|script)\b/i.test(markup) || (/<style\b/i.test(markup) && /filter|@import|\\/i.test(markup))));
          loaded = await probe.film.page.evaluate((selectorFilters) => /** @type {any} */ (window).__filmEditor.stage.clips().map((/** @type {any} */ c) => {
            const css = c.el ? getComputedStyle(c.el) : null;
            const seconds = (/** @type {string} */ value) => value.split(',').map((v) => parseFloat(v) * (v.trim().endsWith('ms') ? 0.001 : 1));
            const timing = css && css.animationName !== 'none' ? { durations: seconds(css.animationDuration), delays: seconds(css.animationDelay) } : null;
            /* The host suppresses filters on hidden clips. A tag or ID rule can otherwise bypass the motion probe
               as a plain source. Read it synchronously, leaving transitions to the probe after its seek. */
            let filtered = css?.filter !== 'none';
            if (selectorFilters && css && !filtered && !timing && !c.row?.class && (c.kind === 'video' || c.kind === 'still')
              && c.el.style.visibility !== 'visible') {
              if ([css.transitionDuration, css.transitionDelay].some((v) => seconds(v).some((s) => s !== 0))) filtered = true;
              else {
                const style = c.el.getAttribute('style');
                try { c.el.style.visibility = 'visible'; filtered = css.filter !== 'none'; }
                finally { if (style === null) c.el.removeAttribute('style'); else c.el.setAttribute('style', style); }
              }
            }
            const all = (/** @type {string} */ value, /** @type {string} */ expected) => value.split(',').every((part) => part.trim() === expected);
            const standardMask = !css || css.maskImage === 'none' || (all(css.maskSize, 'auto') && all(css.maskPosition, '0% 0%')
              && all(css.maskOrigin, 'border-box') && all(css.maskClip, 'border-box') && all(css.maskMode, 'match-source'));
            const simple = Boolean(css && standardMask && css.clipPath === 'none' && !filtered && css.backdropFilter === 'none'
              && css.mixBlendMode === 'normal' && css.borderRadius === '0px' && css.borderWidth === '0px' && css.boxShadow === 'none'
              && css.backgroundColor === 'rgba(0, 0, 0, 0)' && css.backgroundImage === 'none'
              && !timing);
            const hasEffect = Boolean(css && (css.maskImage !== 'none' || css.clipPath !== 'none' || filtered || css.opacity !== '1' || timing));
            const draftStyle = css ? { opacity: Number(css.opacity), maskImage: css.maskImage, maskComposite: css.maskComposite, simple } : null;
            const plainSurface = Boolean(css && standardMask && css.maskImage === 'none' && css.clipPath === 'none' && !filtered
              && css.backdropFilter === 'none' && css.mixBlendMode === 'normal' && css.borderRadius === '0px' && css.borderWidth === '0px'
              && css.boxShadow === 'none' && css.opacity === '1' && css.backgroundImage === 'none' && !timing
              && css.getPropertyValue('object-view-box') === 'none' && css.transitionDuration.split(',').every((v) => parseFloat(v) === 0));
            return { id: c.id, at: c.at, end: c.end, from: c.span.from, to: c.span.to, speed: c.span.speed, hasEffect, draftStyle, plainSurface,
              brokenImage: c.el instanceof HTMLImageElement && c.el.complete && c.el.naturalWidth === 0,
              fit: css ? css.objectFit : null, position: css ? css.objectPosition : null,
              native: Number.isFinite(c.native) ? c.native : null, w: c.nw ?? null, h: c.nh ?? null,
              ...(timing && [...timing.durations, ...timing.delays].every(Number.isFinite) ? { animationTiming: timing } : {}) };
          }), selectorFilters);
          const byId = new Map(loaded.map((c) => [c.id, c]));
          preparing(0.5);
          /* a draft's lines of words, read where each shows (its page open then), frame by frame on the draft's rate:
             the editor's own text when it can hold their look (draft-texts.mjs), else drawn as every page is */
          if (app) for (const row of doc.tracks.flatMap((t) => t.clips)) {
            const c = byId.get(row.id);
            if (!c || kindOf(row) !== 'page' || !isTextClipSrc(row.src) || row.reverse || !(c.speed > 0) || !(c.end > c.at) || textLooks.has(row.id)) continue;
            signal.throwIfAborted();
            const span = frameSpan(c.at, c.end, rate);
            const seconds = Array.from({ length: Math.max(0, span.end - span.start) }, (_, i) => Math.min(c.end - c.at, Math.max(0, (span.start + i) / rate.fps - c.at)));
            if (!seconds.length) continue;
            if (leftToDraw(row.id, tries)) {
              textLooks.set(row.id, { look: { reason: NOT_READ }, seconds });
              continue;
            }
            reading = row.id;
            await probe.film.seek((c.at + c.end) / 2);
            const look = await probe.film.page.evaluate(sampleTextPage, { id: row.id, times: seconds, pageTimes: seconds.map((s) => c.from + s * c.speed) });
            textLooks.set(row.id, { look, seconds });
            reading = '';
          }
          /* a draft's footage and stills the browser would draw (a look, a fade, a motion of their own): the editor's own
             clip, moved by its keyframes as the film moves it, where the browser's frame of it alone is the same picture
             (draft-pictures.mjs); what the editor can't hold stays drawn */
          /* in the order they come on: the probe then only seeks forward (sought back far, a video the host waits on can
             take a second to show its frame) */
          // On short layered edits the same flat-stage reader used for compositing can
          // prove a filter is static without decoding an intermediate frame per clip.
          // It restores hidden clips and rejects dynamic selectors and animated filters.
          const end = loaded.reduce((t, c) => Math.max(t, c.end), 0);
          const count = Math.ceil(end * rate.fps);
          const layers = process.platform === 'win32' && app && ask.footage !== 'render' && count <= 600 && /filter\s*:/i.test(markup)
            ? await metalLayers(probe.film.page, count, rate.fps, end) : null;
          const filtered = new Set(layers?.frames.flat().filter(l => !l.look && l.filter && l.filter !== 'none').map(l => l.id));
          const byStart = (/** @type {{ id: string }} */ r) => byId.get(r.id)?.at ?? Infinity;
          const motionRows = app && ask.footage !== 'render' ? doc.tracks.flatMap((t) => t.clips).sort((x, y) => byStart(x) - byStart(y)) : [];
          for (const [index, row] of motionRows.entries()) {
            preparing(0.5 + 0.4 * index / motionRows.length);
            const c = byId.get(row.id);
            const kind = kindOf(row);
            /* its fades are its opacity's keyframes and its volume line its sound's (written on the sound); another tweak of
               its look over its time is not read here */
            if (!c || pictureMotions.has(row.id) || (kind !== 'video' && kind !== 'still') || row.reverse || row.speedCurve || row.overrides?.some((o) => Object.keys(o).some((k) => k !== 'fade' && k !== 'volume' && k !== 'audio')) || /\.svg$/i.test(row.src)
              || pictureLutsOf(row).length || (kind === 'still' && movedColor(row, doc.keyframes).length) || !(c.speed > 0) || !(c.end > c.at)) continue;
            const fade = fittedFade(clipFade(row), c.end - c.at);
            const probed = await factsOf(clipPath(root, row.src));
            const f = { ...probed, ...(ownSize(probed, c, doc.stage, kind === 'still' ? row.src : undefined) ?? {}) };
            if (!f.w || !f.h) continue;
            /* what the plan places as it is (nle.mjs containMotion) stays as it was */
            const styled = Boolean(row.class || ownLook(row.style ?? '').length || c.hasEffect || lutsOf(row).length || treatOf(row));
            /* the stage behind it filled (video-fill.mjs): no editor's own look draws that, so it is drawn as a picture */
            if (/--of-fill\s*:\s*(?!none\b)\S/.test(row.style ?? '')) {
              pictureMotions.set(row.id, { reason: 'a fill behind it' });
              continue;
            }
            if (!fade) {
              const look = draftLookFor(row, c, kind, f);
              // placementOf in nle.mjs applies a native look's rotation separately and only uses motion for a bake.
              const box = look && row.box ? { ...row.box, r: 0 } : row.box;
              if ((!styled || look) && containMotion(f, doc.stage, box, { fit: c.fit ?? undefined, position: c.position ?? undefined }).kind !== 'bake') continue;
            }
            signal.throwIfAborted();
            if (filtered.has(row.id)) {
              pictureMotions.set(row.id, { reason: 'a filter' });
              continue;
            }
            const span = frameSpan(c.at, c.end, rate);
            const seconds = Array.from({ length: Math.max(0, span.end - span.start) }, (_, i) => Math.min(c.end - c.at, Math.max(0, (span.start + i) / rate.fps - c.at)));
            if (!seconds.length) continue;
            if (leftToDraw(row.id, tries)) {
              pictureMotions.set(row.id, { reason: NOT_READ });
              continue;
            }
            reading = row.id;
            pictureMotions.set(row.id, await draftPictureMotion(probe.film, { id: row.id, kind, at: c.at, length: c.end - c.at, seconds, fade,
              stage: doc.stage, file: { w: f.w, h: f.h }, drawnBy: layerDrawnBy(row), allowRectangle: app === 'jianying' }));
            reading = '';
          }
          if (pictureMotions.size) {
            for (const [id, m] of pictureMotions) draftPictures[several ? `${film.name}/${id}` : id] = 'reason' in m ? m.reason : 'native';
            update(job, { draftPictures: { ...draftPictures } });
          }
          /** @type {(import('../lib/host.mjs').FilmSound & { fade?: [number, number], levels?: [number, number][] })[]} */
          const nestedSounds = probe.film.meta.sounds;
          /* the page is served from the project around a timeline (open: kernel outerProject), so a path it names is of
             that folder, not of the timeline's: `assets/a.mp4`, where the timeline's film says `../../assets/a.mp4` */
          return { byId, nestedSounds, probeUrl: new URL(probe.entry, probe.site.url), served: probe.root, browserVersion };
        } catch (error) {
          if (reading && !signal.aborted) ends.set(reading, (ends.get(reading) ?? 0) + 1);
          reading = '';
          throw error;
        } finally {
          await probe.close();
        }
      });
      if (signal.aborted) throw new Error('cancelled');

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
              return at.origin === probeUrl.origin ? inProject(served, decodeURIComponent(at.pathname.slice(1))) : null;
            } }) : null;
          if (text) {
            const span = frameSpan(c.at, c.end, rate);
            /* a project font goes beside the draft's media, once however many stretches use it */
            const placed = (/** @type {import('./jianying-captions.mjs').DraftFont | undefined} */ font, /** @type {boolean} */ own) => {
              if (!font || !own) return font;
              const name = textFonts.get(font.path) ?? freeName(basename(font.path), new Set(textFonts.values()));
              textFonts.set(font.path, name);
              return { ...font, path: join(final, 'media', 'fonts', name) };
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
            if (process.platform === 'darwin' && kind === 'still' && /\.(?:png|jpe?g)$/i.test(path)) {
              // A failed image falls back to the stage size in the timeline.
              if (c.brokenImage && !(probed?.w && probed.h)) throw unreadableSource(path, row.id, row.src, probed);
              if (!checkedStills.has(path)) {
                if (await truncatedStill(path, signal)) throw unreadableSource(path, row.id, row.src, probed);
                checkedStills.add(path);
              }
            }
            let f = kind === 'page' ? null : { ...probed, ...(ownSize(probed, c, doc.stage, kind === 'still' ? row.src : undefined) ?? {}) };
            /* a drawing has no pixels of its own: it is drawn as big as it shows, so the editor doesn't blow it up */
            if (f?.w && f.h && /\.svg$/i.test(row.src)) {
              const k = pictureRect(kind, { w: f.w, h: f.h }, doc.stage, row.box).w / f.w;
              f = { ...f, w: Math.max(1, Math.round(f.w * k)), h: Math.max(1, Math.round(f.h * k)) };
            }
            const draftLook = fade ? undefined : draftLookFor(row, c, kind, f);
            const moved = pictureMotions.get(row.id), treat = kind === 'video' ? treatOf(row) : null;
            /* another timeline of the export: a clip of its sequence (its sound said once the sounds are read) */
            const into = several && !app && kind === 'page' ? films?.find((f) => f.folder === timelineOfSrc(row.src, film.folder)) : undefined;
            const intoText = into && into !== film ? textOf(into) : undefined;
            const nested = intoText !== undefined && into ? { key: keyOf(into.folder), ...filmDoc(intoText).stage, sound: false, heard, volume } : undefined;
            /* Draft and XML writers serialize fixed clip alpha; FCPXML and OTIO keep it in the rendered media. */
            const nativeAlpha = (app || xmeml) && !fade && !c.animationTiming && c.draftStyle && Number.isFinite(c.draftStyle.opacity) && c.draftStyle.opacity < 1
              ? Math.max(0, c.draftStyle.opacity) : undefined;
            pictures.push({ id: row.id, kind, src: row.src, path, at: c.at, end: c.end, from: c.from, speed: c.speed, box: row.box,
              ...(sourceStarts && kind === 'video' ? { writtenFrom: sourceStarts.get(row.id) ?? c.from, to: c.to } : {}),
              ...(nested ? { nested } : {}),
              ...(kind === 'video' && row.speedCurve ? { curve: row.speedCurve, to: c.to } : {}),
              ...(row.reverse ? { reverse: true, to: c.to } : {}), ...(treat?.speed || treat?.curve ? { paced: true } : {}),
              ...(draftLook ? { draftLook } : {}), ...(moved && !('reason' in moved) ? { draftMotion: moved } : {}),
              ...(nativeAlpha != null ? { alpha: nativeAlpha } : {}),
              track: ti, hidden: Boolean(track.hidden || row.disabled), styled: Boolean(row.class || ownLook(row.style ?? '').length || c.hasEffect),
              ...(c.fit ? { fit: c.fit } : {}), ...(c.position ? { position: c.position } : {}), ...(fade ? { faded: true, fade } : {}), facts: f,
              ...(c.animationTiming ? { animationTiming: c.animationTiming } : {}) });
          }
          if (kind === 'sound' || kind === 'video') {
            const repair = audioRepairOf(row);
            const repaired = repair && inProject(root, repair.src);
            const audio = repaired && existsSync(repaired) ? repaired : path;
            const f = await factsOf(audio);
            /* another of its file's sounds than the first (film.html's #track=): taken out of it into a file of its
               own, which every editor plays (none picks a stream of a file the same way) */
            const stream = audio === path ? row.stream ?? 1 : 1;
            const own = stream > 1 && f.hasAudio ? await soundOfFile(path, stream, join(scratch, 'sounds'), signal) : null;
            /* its volume over its time, at seconds into it on the film; where it gives way to speech, as the page worked it out */
            const levels = clipAudio(row)?.duck ? nestedSounds.find((s) => s.clip === row.id)?.levels
              : clipLevels(row, { from: c.from, to: c.to, speed: c.speed, ...(row.speedCurve ? { clock: curveClock(row.speedCurve, c.from, c.to, c.speed) } : {}) });
            /* how it is changed (its audio): its sound made as the film plays it, a file of its own */
            const settings = clipAudio(row), mix = clipMix(row);
            const chain = [...(mix.chain ?? []), ...audioSteps(settings)], retuned = settings?.preservesPitch === false && (c.speed !== 1 || Boolean(row.speedCurve));
            if (f.hasAudio && heard && (chain.length || retuned) && c.to > c.from) {
              const joined = nestedSounds.find((s) => s.clip === row.id)?.joined;
              const bakedFrom = { from: c.from, to: c.to, speed: c.speed, ...(row.speedCurve ? { curve: row.speedCurve } : {}), ...(row.reverse ? { reverse: true } : {}) };
              const made = await changedSound({ file: audio, ...(stream > 1 ? { stream } : {}), ...bakedFrom,
                ...(retuned ? { preservesPitch: false } : {}), ...(chain.length ? { chain } : {}), ...(joined ? { joined } : {}) }, join(scratch, 'sounds'), signal);
              sounds.push({ id: row.id, src: `${row.src}#sound=${row.id}`, path: made, at: c.at, from: 0, to: (c.to - c.from) / c.speed, speed: 1, bakedFrom, volume,
                enabled: heard, role: mix.role ?? soundStem(row.src), track: ti, sourceRow: sourceRows.get(row.id), facts: await factsOf(made),
                extracted: `${basename(row.src).replace(/\.[^.]+$/, '')} - ${row.id} sound`,
                ...(kind === 'video' && audio === path ? { picture: row.id } : {}), ...(fade ? { fade } : {}), ...(levels ? { levels } : {}) });
            } else if (f.hasAudio) {
              sounds.push({ id: row.id, src: own ? `${row.src}#track=${stream}` : repair && audio !== path ? repair.src : row.src, path: own ?? audio, at: c.at, from: c.from, to: c.to, speed: c.speed, volume,
                enabled: heard, role: mix.role ?? soundStem(row.src), track: ti, sourceRow: sourceRows.get(row.id), facts: own ? await factsOf(own) : f,
                ...(own ? { extracted: `${basename(row.src).replace(/\.[^.]+$/, '')} - sound ${stream}` } : {}),
                ...(kind === 'video' && audio === path ? { picture: row.id } : {}), ...(row.speedCurve ? { curve: row.speedCurve } : {}), ...(row.reverse ? { reverse: true } : {}), ...(fade ? { fade } : {}), ...(levels ? { levels } : {}) });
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
              // The preview serves sibling timelines from their outer project. Its URL is relative to that root,
              // while NLE source names share a namespace with the current timeline's authored clip paths.
              const servedPath = decodeURIComponent(url.pathname.slice(1));
              const source = url.origin === probeUrl.origin ? inProject(served, servedPath) : null;
              if (!source) throw new ExportError(`Cannot export audio clip "${sound.clip}": ${sound.src} is not a project path.`);
              const src = relative(root, join(served, servedPath)).split(sep).join('/');
              const f = await factsOf(source);
              if (f.hasAudio === undefined) throw unreadableSource(source, sound.clip, src, f);
              const stream = sound.stream ?? 1;
              const held = f.sounds ?? (f.hasAudio ? 1 : 0);
              if (stream > 1 && stream > held) throw new MissingAudioTrackError({ clip: sound.clip, source: src, requested: stream, available: held });
              if (!f.hasAudio) {
                if (sound.audioOnly) throw new UnavailableMediaError({ clip: sound.clip, source: src, reason: 'noAudio' });
                continue;
              }
              const { chain, joined } = sound, retuned = sound.preservesPitch === false && (sound.speed !== 1 || Boolean(sound.curve));
              if (heard && (chain?.length || retuned)) {
                const bakedFrom = { from: sound.from, to: sound.to, speed: sound.speed, ...(sound.curve ? { curve: sound.curve } : {}), ...(sound.reverse ? { reverse: true } : {}) };
                const made = await changedSound({ file: source, ...(stream > 1 ? { stream } : {}), ...bakedFrom,
                  ...(retuned ? { preservesPitch: false } : {}), ...(chain?.length ? { chain } : {}), ...(joined ? { joined } : {}) }, join(scratch, 'sounds'), signal);
                sounds.push({ id: sound.clip, src: `${src}#sound=${sound.clip}`, path: made, at: sound.at, from: 0, to: (sound.to - sound.from) / sound.speed, speed: 1, bakedFrom,
                  volume: sound.volume, enabled: heard, role: sound.role ?? soundStem(src), track: ti, facts: await factsOf(made),
                  extracted: `${basename(src).replace(/\.[^.]+$/, '')} - ${sound.clip.split('/').at(-1)} sound`,
                  ...(sound.fade ? { fade: sound.fade } : {}), ...(sound.levels?.length ? { levels: sound.levels } : {}), ...(within !== undefined ? { within } : {}) });
                continue;
              }
              const own = stream > 1 ? await soundOfFile(source, stream, join(scratch, 'sounds'), signal) : null;
              sounds.push({ id: sound.clip, src: own ? `${src}#track=${stream}` : src, path: own ?? source,
                at: sound.at, from: sound.from, to: sound.to, speed: sound.speed, volume: sound.volume, enabled: heard,
                role: sound.role ?? soundStem(src), ...(sound.chain ? { chain: sound.chain } : {}), track: ti, facts: own ? await factsOf(own) : f,
                ...(own ? { extracted: `${basename(src).replace(/\.[^.]+$/, '')} - sound ${stream}` } : {}),
                ...(sound.curve ? { curve: sound.curve } : {}), ...(sound.reverse ? { reverse: true } : {}), ...(sound.fade ? { fade: sound.fade } : {}), ...(sound.levels?.length ? { levels: sound.levels } : {}),
                ...(within !== undefined ? { within } : {}) });
            }
          }
        }
      }
      for (const p of pictures) if (p.nested) p.nested.sound = sounds.some((s) => s.within === p.id);
      const clipless = !pictures.length && !sounds.length && !texts.length;
      let captionFrames = 0;
      if (clipless && (fcp || app)) {
        // A subtitle-only edit still has a timeline when this editor receives the words themselves.
        // Follow the target's caption frame rounding, including the draft's one-frame minimum.
        const spans = fcp ? filmSubtitleSequence(cues) : cues;
        for (const cue of spans) {
          const span = app ? draftCaptionSpan(cue, rate) : frameSpan(cue.startMs / 1000, (cue.startMs + cue.durMs) / 1000, rate);
          if (span && span.end > span.start) captionFrames = Math.max(captionFrames, span.end);
        }
      }
      if (captionFrames) duration = captionFrames / rate.fps;
      const empty = clipless && !captionFrames;
      if (empty && !several) throw new TimelineContentError('emptyTimeline', 'the film is empty');

      return { ...film, root, doc, markup, head: markup.split(/<body\b/i)[0], cues, shown, markers, fonts, scratch,
        pictures, sounds, texts, duration, byId, browserVersion, empty };
    };
    try {
      /** @type {Awaited<ReturnType<typeof readNle>>[]} */
      const read = new Array(reading.length);
      // Preparation occupies the first 3% for both draftProgress and frames. Report a finer phase
      // percentage while inspecting longer timelines, leaving rendering and its time estimate untouched.
      const progress = new Array(reading.length).fill(0);
      const report = (/** @type {number} */ index, /** @type {number} */ fraction) => {
        progress[index] = Math.max(progress[index], fraction); // read again in another browser, it holds until past it
        const portion = Math.floor(progress.reduce((sum, part) => sum + part, 0) * 100 / reading.length) / 100;
        if (portion > (job.phaseProgress ?? 0)) update(job, { phaseProgress: portion,
          progress: Math.round((0.01 + (PREPARED - 0.01) * portion) * 1000) / 1000 });
      };
      update(job, { phase: 'preparing', progress: 0.01, phaseProgress: 0 });
      const limit = Math.max(1, Math.min(4, Math.floor(probeConcurrency ?? availableParallelism() / 2) || 1));
      signal.addEventListener('abort', closeProbes, { once: true });
      try {
        await eachLimited(reading, limit, async (film, index) => {
          read[index] = await readNle(film, (fraction) => report(index, fraction));
          report(index, 1);
        });
        signal.throwIfAborted();
        // The first timeline in the project supplies the cover even when a later one finished first.
        const first = app === 'jianying' && read.find((t) => t.chosen && t.byId.size);
        if (first) {
          // The editing probe exposes hidden tracks. Open the frozen, visible edit in its browser for the home card.
          const card = await browserFor().then((browser) => open(first.root, { timeline: first.text, browser, signal })).catch(() => null);
          if (card) {
            try {
              await card.film.seek(0);
              const { width, height } = card.film.meta;
              const previewWidth = Math.max(1, Math.round(width * Math.min(1, 320 / Math.max(width, height))));
              draftCover = await card.film.capture({ format: 'jpeg', width: previewWidth, quality: 85 });
            } catch {
              // A preview that Chromium cannot draw must not prevent delivery of editable source media.
            } finally { await card.close().catch(() => {}); }
          }
          signal.throwIfAborted();
        }
      } finally {
        signal.removeEventListener('abort', closeProbes);
        await closeProbes();
      }
      /* a timeline asked for with nothing in it is left out, unless another plays it */
      const playedKeys = new Set(read.flatMap((t) => t.pictures.flatMap((p) => (p.nested ? [p.nested.key] : []))));
      const kept = read.filter((t) => !t.empty || playedKeys.has(keyOf(t.folder)));
      if (!kept.some((t) => t.chosen)) throw new TimelineContentError('emptyTimeline', 'the film is empty');

      await requireDestination(destination);
      await mkdir(staging);
      ownsStage = true;
      stage = await observeDraftStage(staging, destination);
      await mkdir(join(staging, 'media'));
      const shared = nleShared();
      /** @type {Awaited<ReturnType<typeof draftCaches>> | undefined} */
      let cacheFor;
      /** A timeline planned: its stems mixed, its clips on the editor's tracks. @param {(typeof kept)[number]} t */
      const planOf = async (t) => {
        const { doc, sounds, duration, scratch } = t;
        /* stems: each role's sound mixed (what is heard: muted tracks and silenced clips out) */
        /** @type {Map<import('./nle.mjs').SoundRole, string>} */
        const stems = new Map();
        if (mode === 'stems') {
          phase(job, 'audio');
          for (const role of STEMS) {
            const part = sounds.filter((x) => x.enabled && x.role === role);
            if (!part.length) continue;
            if (signal.aborted) throw new Error('cancelled');
            const file = join(scratch, `${role}.wav`);
            await mix(part.map((x) => ({ file: x.path, ...(x.chain ? { chain: x.chain } : {}), at: x.at, volume: x.volume,
              ...(x.curve ? { from: 0, to: (x.to - x.from) / x.speed, speed: 1, bent: { from: x.from, to: x.to, speed: x.speed, curve: x.curve, ...(x.reverse ? { reverse: true } : {}) } }
                : { from: x.from, to: x.to, speed: x.speed, reverse: x.reverse }),
              ...(x.fade || x.levels?.length ? { fade: { in: x.fade?.[0] ?? 0, out: x.fade?.[1] ?? 0, length: (x.to - x.from) / x.speed, skip: 0,
                ...(x.levels?.length ? { levels: x.levels } : {}) } } : {}) })),
              duration || 0.001, file, SOUND_CODECS.wav);
            stems.set(role, file);
          }
        }
        if (mode === 'clips' && app === 'jianying' && ask.footage === 'render' && ask.media !== 'link') {
          /** @type {Map<string, string | undefined>} Identical trims, including a rejected sustained sound, are read only once. */
          const checked = new Map();
          for (const [i, p] of t.pictures.entries()) {
            if (p.speed === 1 || !p.facts?.hasAudio || !p.facts.channels) continue;
            const timing = draftTimedRange(p, rate.fps);
            if (!timing || containMotion(p.facts, doc.stage, p.box, { fit: p.fit, position: p.position }).kind !== 'none') continue;
            const key = JSON.stringify([p.path, timing.start, timing.end, timing.speed, timing.frames]);
            if (!checked.has(key)) checked.set(key, await prepareDraftTimedSound(timing, p.path, p.facts.channels, join(scratch, `timed-${i}.f32le`), signal, run));
            p.timedAudio = checked.get(key);
          }
        }
        const plan = planNleTimeline({ stage: doc.stage, duration: duration || 0.001, pictures: t.pictures, sounds },
          { title: several ? safeName(t.name) : title, fps, audio: mode, media: ask.media ?? 'copy', mediaDir: join(final, 'media'), stems: [...stems.keys()],
            audioTracks: fcp || app || otio ? 'source' : 'roles', alpha: prores ? 'prores4444' : 'png', editable: Boolean(app), embeddedAudio: Boolean(app), draftAudioSlices: app === 'jianying', footage: ask.footage ?? 'auto',
            /* Premiere Pro and DaVinci Resolve: footage drawn with its look comes as itself too, under the drawing; the
               sound of a timeline played as a clip is heard on the one playing it (Resolve drops a nested sequence's audio) */
            fcpxmlRetime: process.platform === 'darwin' && Boolean(fcp),
            originals: xmeml, opacityFades: xmeml, draftOriginals: Boolean(app && ask.media === 'link'),
            ...(xmeml ? { nestedSound: /** @type {const} */ ('out') } : {}), shared, ...(several ? { key: keyOf(t.folder) } : {}) });
        if (xmeml && t.markers.length) plan.sequenceMarkers = sequenceMarkers(t.markers, plan);
        // Only rendered media uses the cache. A native draft needs no engine fingerprint.
        const cache = app && plan.files.some((file) => file.job.kind === 'render')
          ? await (cacheFor ??= await draftCaches())(t.root, t.browserVersion, plan.files) : null;
        return { ...t, stems, plan, cache };
      };
      /** @typedef {Awaited<ReturnType<typeof planOf>>} Planned */
      /** @type {Planned[]} */
      const timelines = [];
      for (const t of kept) timelines.push(await planOf(t));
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
          if (job.kind !== 'render' || owner.get(file)?.ctx !== t) continue;
          const track = t.doc.tracks.find((tr) => tr.clips.some((c) => c.id === job.clip));
          const row = track?.clips.find((c) => c.id === job.clip);
          const p = t.pictures.find((x) => x.id === job.clip);
          if (!track || !row || !p) continue;
          const key = JSON.stringify({ head: movedFilmText(t.head, t.folder, ''), stage: t.doc.stage, muted: Boolean(track.muted),
            row: { ...mapClipSources(row, src => srcOutOf(src, t.folder)), at: undefined }, native: t.byId.get(job.clip)?.native ?? null,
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
      const others = [...owner.keys()].filter((f) => f.job.kind !== 'render' && f.job.kind !== 'link');
      const bar = app ? draftMediaProgress(totalFrames, others) : null;
      const draft = bar && totalFrames ? draftProgress(totalFrames, (event) => update(job, { ...event, progress: bar.drawing(event.progress) })) : null;
      const tick = frames(job, 0.88);
      /** @type {Map<string, number>} */
      const drawnFrames = new Map();
      const budget = machine();
      // A cropped 4K clip still needs full-size decoder surfaces. Account for
      // the largest source actually being rendered, excluding native references.
      const largest = timelines.map((t) => t.doc.stage).reduce((a, b) => (a.w * a.h >= b.w * b.h ? a : b));
      const windows = process.platform === 'win32';
      let each = windows ? peakWorkerMemory(largest) : app && (alpha === 'auto' || alpha === 'png') ? drawingMemory(largest) : undefined;
      if (each) {
        for (const file of renders) {
          const media = file.job;
          if (media.kind !== 'render') continue;
          const p = ownerOf(file).ctx.pictures.find(p => p.id === media.clip);
          const { w, h } = p?.facts ?? {};
          if (windows) {
            const decoders = p?.kind === 'video' ? decoderMemory({ w: w ?? 0, h: h ?? 0 }) : 0;
            each = Math.max(each, peakWorkerMemory(media.layer ?? largest, decoders));
          } else if (p?.kind === 'video' && w && h) each = Math.max(each, drawingMemory({ w, h }));
        }
      }
      let free = defaultWorkers(budget, totalFrames, each);
      /* as many as the processor takes (memory aside), the memory free read again while every browser is drawing
         and a page waits for one (moreWorkers), once the browsers last started have drawn ten seconds (a browser just
         started has yet to take what it will) */
      const most = defaultWorkers({ ...budget, available: Infinity }, totalFrames);
      let granted = free, grantedAt = Date.now();
      const postWorkers = postprocessingLimit(free, availableParallelism());
      const takePost = workGate(postWorkers);
      update(job, { renderWorkers: renders.length ? free : 0, postWorkers: renders.length ? postWorkers : 0 });
      /* the chip's ProRes until one of the pages has to do without it: the rest do without it too */
      let hardware = true;
      const stop = new AbortController();
      /** The process the pages draw in, started on the first cache miss and shared; another once it has ended.
       * @type {ReturnType<typeof drawer> | undefined} */
      let pool;
      const memory = windows && renders.length ? watchWindowsMemory() : null;
      /** @type {Promise<void> | undefined} */
      let closingPool;
      const closePool = () => (closingPool ??= pool?.close());
      // A page stuck in frame(t) cannot settle until its worker closes. Keep the pool lazy for cached pages.
      const closeOnStop = () => { closePool()?.catch(() => {}); };
      stop.signal.addEventListener('abort', closeOnStop, { once: true });
      const quit = () => stop.abort();
      signal.addEventListener('abort', quit, { once: true });
      if (signal.aborted) quit();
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
        const candidate = codec === 'h264' ? chipCodec(codec, 'master') : codec;
        const chip = candidate ? await hardwareEncoder(candidate, have) : null;
        try {
          return await draw(await formats(chip));
        } catch (e) {
          /* the chip's encoder gave up partway: the page again without it, and the rest of this launch does without it (a
             full disk is no encoder's doing) */
          if (!chip || stop.signal.aborted || failureOf(e) !== 'encoder') throw e;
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
       * @param {string} from @param {string} to @param {{ w: number, h: number }} stage @param {number} frames
       */
      const opaqueH264 = async (from, to, stage, frames) => {
        const fps = rate.fps;
        const pix = `${EVEN},${YUV_709('yuv420p')}`;
        const made = async (/** @type {string | null} */ chip) => encoding('h264', 'master', stage, fps, have, chip, chip ? await holdsQuality(chip) : false);
        const candidate = chipCodec('h264', 'master');
        let chip = candidate ? await hardwareEncoder(candidate, have) : null;
        if (chip && (await made(chip)).encoder !== chip) chip = null;
        const checkMaster = chip === 'h264_videotoolbox' && frames <= 60 && stage.w * stage.h <= 2_100_000
          && !(stage.w % 2 || stage.h % 2);
        if (chip && !checkMaster) {
          const video = [...(await made(chip)).format.video, ...H264_709];
          const moments = momentsOf(0, frames);
          /* a moment's frames read from the file at their times (each a whole picture: -ss lands on it) */
          const check = await keepsChange(moments, async (run) => ({ input: ['-ss', String(Math.max(0, (run[0] - 0.5) / fps)), '-i', from, '-frames:v', String(run.length)], data: Buffer.alloc(0) }),
            { format: { video, pix } }).catch(() => ({ kept: false }));
          if (!check.kept) chip = null;
        }
        const encode = async (/** @type {string | null} */ chip) => {
          const { encoder, format } = await made(chip);
          const input = windows ? ['-threads:v', '2'] : [];
          const output = windows && encoder === 'libx264' ? ['-threads:v', '4'] : [];
          await withNvencSlot(encoder, () => run([...input, '-i', from, '-map', '0:v:0', '-an', '-vf', pix, '-r', ffmpegRate(exactRate(fps)), ...format.video, ...output, ...H264_709, to], stop.signal), stop.signal);
          return encoder;
        };
        try {
          const encoder = await encode(chip);
          if (checkMaster && !await masterKeepsChange(from, to, pix, stage, frames, stop.signal).catch(() => false)) {
            stop.signal.throwIfAborted();
            return encode(null);
          }
          return encoder;
        } catch (e) {
          if (!chip || stop.signal.aborted || failureOf(e) !== 'encoder') throw e;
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
       * @param {(frames: number) => void} setDuration
       * @param {FinishedPage['read'] | undefined} layerAlpha
       * @returns {Promise<FinishedPage>}
       */
      const finishPage = async (file, p, drawnFile, setDuration, layerAlpha) => {
        const { ctx, plans } = ownerOf(file);
        const fps = rate.fps;
        const at = performance.now();
        const keptFile = `${staged(file)}.kept.mov`;
        try {
          // The helper inspected every output pixel and verified the encoded frame count.
          // Opaque H.264 needs the original cadence, so there is nothing to deduplicate.
          const opaque = alpha === 'auto' && layerAlpha?.spans.every(s => s.opaque);
          const kept = opaque && layerAlpha ? { frames: layerAlpha.frames, kept: layerAlpha.frames, file: drawnFile }
            : await keepChanges(drawnFile, stop.signal, 'png', keptFile);
          // The hash pass counts every original video packet. Repeated pictures still count toward the duration.
          setDuration(kept.frames);
          const read = layerAlpha && kept.frames === layerAlpha.frames
            ? { ...layerAlpha, frames: kept.kept } : await draftAlpha(kept.file, stop.signal, fps);
          const readSeconds = (performance.now() - at) / 1000;
          const encodeAt = performance.now();
          /** @param {Omit<FinishedPage, 'keptFrames' | 'readSeconds' | 'encodeSeconds'>} more @returns {FinishedPage} */
          const done = (more) => ({ keptFrames: kept.kept, readSeconds, encodeSeconds: (performance.now() - encodeAt) / 1000, ...more });
          if (alpha === 'auto' && read.spans.every((s) => s.opaque)) {
            const encoder = await opaqueH264(drawnFile, staged(file), ctx.doc.stage, kept.frames);
            return done({ read, crop: null, parts: null, codec: 'h264', encoder, transparentCodecs: [] });
          }
          const fw = file.video?.w ?? ctx.doc.stage.w, fh = file.video?.h ?? ctx.doc.stage.h;
          const crop = read.frames === kept.kept ? draftCrop(read.crop, { w: fw - (fw % 2), h: fh - (fh % 2) }) : null;
          const premultiply = read.spans.some((s) => !s.opaque);
          const placements = plans.flatMap((plan) => plan.video).flatMap((t) => t.clips).filter((c) => c.fileId === file.id);
          const collisions = Array.from({ length: 15 }, (_, i) => draftPartPath(file.path, `.part-${i + 1}`).normalize('NFD').toLowerCase());
          const split = !!rgbProfile && p.kind === 'page' && !crop && placements.length === 1 && placements[0].in === 0 && !placements[0].speed
            && !plans.flatMap((plan) => plan.files).some((f) => f !== file && collisions.includes(f.path.normalize('NFD').toLowerCase()));
          const codec = await finishDraftPicture(kept.file, staged(file), { fps, crop, premultiply, signal: stop.signal,
            ...(!split && rleProfile && premultiply ? { codec: 'auto', kept: kept.kept } : { codec: 'png' }) });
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
          await rm(keptFile, { force: true });
        }
      };
      /** @param {import('./nle.mjs').NleFile} file @param {number} workers @param {() => void} drawn */
      const page = async (file, workers, drawn) => {
        const started = performance.now();
        const { ctx, plans } = ownerOf(file);
        const { root, doc, markup, pictures, byId, cache } = ctx;
        const { clip: id, frames, fullSource, layer, time: played } = /** @type {Extract<import('./nle.mjs').NleMediaJob, { kind: 'render' }>} */ (file.job);
        /* a layer several clips play, each from its own point at its own speed: its clips end where it does at most */
        const shared = Boolean(fullSource || played);
        const p = /** @type {import('./nle.mjs').NlePicture} */ (pictures.find((x) => x.id === id));
        const track = doc.tracks.find(t => t.clips.some(c => c.id === id));
        const row = track?.clips.find(c => c.id === id);
        const span = byId.get(id);
        const native = span?.native ?? p.facts?.duration ?? Infinity;
        // The timeline already validated this trim. Cutting a rendered layer back to the
        // shorter metadata duration can leave an empty frame before its neighbour.
        const limit = p.kind === 'video' ? Math.max(native, span?.to ?? 0) : native;
        /* as long as its frames on the sequence: a page holds its last frame (its seconds at its speed), a still lasts as
           long as it is told */
        const seconds = frames / rate.fps;
        const time = played ? [played[0], Math.min(limit, played[1])]
          : p.curve && p.to != null ? [p.from, p.to]
          : p.kind === 'video'
            ? p.reverse && p.to != null ? [Math.max(p.from, p.to - seconds * p.speed), p.to] : [p.from, Math.min(limit, p.from + seconds * p.speed)]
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
        // clipFilm resets placement to zero. A move that preserves the trim,
        // frame count and background can reuse exactly the same media.
        const isolated = row && !shared && !layer;
        const cacheKey = cache?.keyOf({ head: ctx.head, stage: doc.stage, time, ground: !!ground, muted: !!track?.muted,
          row: isolated ? { ...row, at: undefined } : row, frames, fullSource,
          fps: rate.fps, alpha, rgbProfile, rleProfile, footage: ask.footage, job: file.job });
        const hit = cache && cacheKey ? await cache.get(cacheKey, staged(file)) : null;
        if (hit) {
          file.durationFrames = hit.durationFrames;
          for (const t of plans.flatMap((plan) => plan.video)) for (const c of t.clips) if (c.fileId === file.id && hit.durationFrames < frames) {
            c.out = shared ? Math.min(c.out, hit.durationFrames) : hit.durationFrames;
            c.end = c.start + Math.round((c.out - c.in) / (c.speed ?? 1));
          }
          restoreCrop(file, hit.crop);
          restoreParts(file, hit.parts);
          draft?.cached(frames);
          const bytes = (await Promise.all((hit.parts ?? [{ suffix: '' }]).map((/** @type {{suffix:string}} */ part) => stat(draftPartPath(staged(file), part.suffix))))).reduce((n, s) => n + s.size, 0);
          reportMedia({ clip: several ? `${ctx.name}/${id}` : id, cached: true, bytes, seconds: (performance.now() - started) / 1000, crop: hit.crop, parts: hit.parts });
          return;
        }
        const progress = draft?.start(frames, workers);
        /** @type {string[]} */ let dependencies = [];
        /** @type {Map<string, string>} */ let dependencySignatures = new Map();
        let cacheable = false;
        let renderSeconds = 0;
        let heldFrames = 0;
        /** @type {FinishedPage['read'] | undefined} */ let layerAlpha;
        /** its renders' seeks and captures, their counts and milliseconds @type {Record<string, number>} */
        const drawing = {};
        /* a draft's page with its alpha (`auto`, `png`) is drawn as the browser draws it (render's AS_DRAWN: its PNGs,
           every frame, nothing encoded while the browsers draw; a picture its documents say has not changed taken once,
           render's holdStill), and finished after in one pass (finishPage) */
        const asDrawn = Boolean(app) && (alpha === 'auto' || alpha === 'png') && !ground;
        // A reverse video starts at its precise source out-point. Millisecond serialization
        // can select a later frame and push the temporary layer across the next FCPXML cut.
        // A zero or malformed cut marker still uses millisecond timing in the film reader.
        const exactReverse = process.platform === 'darwin' && fcp && p.kind === 'video' && p.reverse
          && row && !frameCutRate(row) && rate.fps >= 1 && rate.fps <= 120
          && time.every((n) => Number.isFinite(n) && (n === 0 || n >= 1e-6))
          && time.some((n) => n !== Number(n.toFixed(3)));
        const drawnFile = asDrawn ? `${staged(file)}.drawn.mov` : staged(file);
        try {
          const one = layer ? await layerFilm(root, id, layer, time, doc, markup, played ? 1 : undefined)
            : fullSource ? await sourceClipFilm(root, p, native, doc, markup)
            : await clipFilm(root, id, { change: { time, disabled: undefined, /* all of its part, over exactly its frames */ ...(p.curve ? { speed: (time[1] - time[0]) / seconds } : {}) },
              neutralOpacity: p.alpha != null, doc, timeline: markup, privateRate: exactReverse ? rate.fps : undefined });
          try {
            /** @param {Record<string, unknown>} how @param {string} [to] */
            const draw = async (how, to = staged(file)) => {
              stop.signal.throwIfAborted();
              const result = await lasting(job, stop.signal, (start, onKept, onBrowsers) => {
                stop.signal.throwIfAborted();
                if (!pool || pool.ended()) pool = drawer();
                const routes = routeOptions(job);
                return pool.render([one.dir], { ...routes,
                  ...('clipView' in one && one.clipView ? { clipView: one.clipView } : {}),
                  root, alpha: !ground, silent: true, fps: rate.fps, out: to, signal: stop.signal, workers, dependencies: true,
                  ...(ground ? { format: how.format, ...(how.keepsChange ? { keepsChange: how.keepsChange } : {}) } : how), ...start, onKept,
                  onWorkerLimit: (/** @type {number} */ n) => { onBrowsers(n); routes.onWorkerLimit?.(n); },
                  /* frames as drawn are encoded once they are all drawn (finishPage): the encoder is said then */
                  onEncoder: (/** @type {string} */ encoder) => { if (encoder !== 'copy') update(job, draft ? { encoder } : { encoder, rate: 0, etaMs: null }); },
                  /* a page drawn again counts from where it was: it holds until the second drawing passes it */
                  onProgress: (/** @type {number} */ done) => {
                    if (progress) return progress.report(done);
                    drawnFrames.set(file.id, Math.max(drawnFrames.get(file.id) ?? 0, done));
                    tick([...drawnFrames.values()].reduce((n, d) => n + d, 0), totalFrames);
                  },
                });
              }, memory ?? {});
              if (result.encoder !== job.encoder && result.encoder !== 'copy') update(job, { encoder: result.encoder });
              dependencies = result.dependencies ?? [];
              dependencySignatures = new Map(result.dependencySignatures ?? []);
              cacheable = result.cacheable === true;
              heldFrames = result.heldFrames ?? 0;
              layerAlpha = result.layerAlpha;
              noteDrawing(job, result);
              for (const [k, v] of Object.entries(result.drawing ?? {})) drawing[k] = (drawing[k] ?? 0) + v;
              return result;
            };
            if (asDrawn) {
              // pictureKeys can only hold HTML pages. In an isolated video it seeks the first frame
              // of each chunk just to return unknown, before the normal warm-up and exact seeks.
              // An animated element can depend on how many times the host settles its first
              // style. Leave its original load, key scan and warm-up sequence intact.
              const draftSeek = process.platform === 'win32' && p.kind === 'video';
              const draftVideo = draftSeek && !byId.get(id)?.animationTiming;
              await draw({ format: AS_DRAWN, holdStill: !draftVideo, draftVideo, draftSeek,
                draftStaging: true, draftLayer: p.kind === 'video' && !layer && !shared }, drawnFile);
            }
            else if (app && alpha !== 'png') await asEditorsPlay(draw, alpha === 'prores' ? 'prores' : 'h264', doc.stage);
            else if ((await draw(pngFormat ? { format: pngFormat } : { hardware })).encoder === 'prores_ks') hardware = false;
          } finally {
            await one.remove();
          }
        } finally {
          renderSeconds = (performance.now() - started) / 1000;
        }
        progress?.drawn(heldFrames);
        // A completed page keeps its browser permits until a postprocessing slot is ready. This bounds the waiting
        // media and memory, while allowing the GPU to draw the next page alongside a bounded CPU stage.
        const postWaitingAt = performance.now();
        const releasePost = await takePost(stop.signal);
        const postWaitSeconds = (performance.now() - postWaitingAt) / 1000;
        drawn();
        try {
          /* a source shorter than its place by a frame of rounding: the clip ends where its picture does */
          const setDuration = (/** @type {number} */ made) => {
            if (made <= 0 || made === frames) return;
            file.durationFrames = made;
            for (const t of plans.flatMap((plan) => plan.video)) for (const c of t.clips) if (c.fileId === file.id) {
              c.out = shared ? Math.min(c.out, made) : made;
              c.end = c.start + Math.round((c.out - c.in) / (c.speed ?? 1));
            }
          };
          if (!asDrawn) setDuration(await countFrames(drawnFile));
          const postStarted = performance.now();
          /** @type {Awaited<ReturnType<typeof finishPage>> | null} */
          const finished = asDrawn ? await lasting(job, stop.signal, () => finishPage(file, p, drawnFile, setDuration, layerAlpha), memory ?? {}) : null;
          if (asDrawn) await rm(drawnFile, { force: true });
          const sourceFrames = file.durationFrames;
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
            const temp = `${staged(file)}.audio.mov`, bent = audio.curve ? `${staged(file)}.audio.wav` : null;
            try {
              if (bent) await curvedSound({ ...audio, file: audio.path, curve: /** @type {[number, number][]} */ (audio.curve) }, bent, stop.signal);
              await run(['-i', staged(file), ...(bent ? ['-i', bent] : ['-ss', String(audio.from), '-t', String(audio.to - audio.from), '-i', audio.path]),
                '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy',
                '-af', `${bent ? 'anull' : `${audioDirection(audio)},${tempo(audio.speed)}`},apad=whole_dur=${seconds},atrim=0:${seconds}`,
                '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', String(file.audio?.channels ?? 2), '-t', String(seconds), temp], stop.signal);
              await rename(temp, staged(file));
            } finally { await rm(temp, { force: true }); if (bent) await rm(bent, { force: true }); }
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
          progress?.finished();
        } finally {
          releasePost();
          if (asDrawn) await rm(drawnFile, { force: true });
        }
      };
      try {
        let left = totalFrames;
        for (const file of renders) {
          /* with little memory left, the pages drawing go on and no other begins */
          while ((!free || (drawing.size && memoryShort())) && !failed) {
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
          if (stop.signal.aborted) break;
          const workers = shareOf(free, framesOf(file), left, defaultWorkers(budget, framesOf(file), each));
          left -= framesOf(file);
          free -= workers;
          /* Browser permits return once a bounded postprocessing slot is ready; waiting pages retain theirs. */
          /** @type {() => void} */
          let drawn = () => {};
          const slot = new Promise((r) => { drawn = () => r(undefined); }).then(() => { drawing.delete(slot); free += workers; });
          drawing.add(slot);
          pages.push(page(file, workers, drawn).catch((e) => {
            const media = file.job;
            if (!failed && media.kind === 'render' && e?.code !== 'EXPORT_MEMORY_LOW' && (e instanceof RendererStoppedError || (e instanceof PageFrameError && e.pageFrameFailure?.clip === media.clip))) {
              // A shared process may serve several clips. Report the interrupted request that failed first.
              const row = ownerOf(file).ctx.doc.tracks.flatMap((track) => track.clips).find((clip) => clip.id === media.clip);
              if (row) {
                const detail = { clip: row.id, source: row.src,
                  ...(e instanceof PageFrameError ? { renderTime: e.pageFrameFailure?.time } : {}) };
                failed = new NleRendererClipError(e.message, detail);
              }
            }
            failed ??= e;
            stop.abort();
          }).finally(drawn));
        }
        await Promise.all(pages);
      } finally {
        memory?.stop();
        if (memory) recordMemory(job, memory.stats, granted);
        signal.removeEventListener('abort', quit);
        stop.signal.removeEventListener('abort', closeOnStop);
        await closePool();
      }
      if (signal.aborted) throw new Error('cancelled');
      if (failed) throw failed;

      update(job, { phase: 'encoding', phaseProgress: null, progress: bar?.media(0) ?? 0.9, rate: 0, etaMs: null });
      /** @type {{ browser?: import('playwright-core').Browser }} */
      const raster = {};
      try {
        await writeNleMedia(others, signal, async (file, partial) => {
          const make = file.job;
          const to = staged(file);
          // The whole source is processed, even when a draft uses only a short excerpt of it.
          const seconds = make.kind === 'transcode' && make.segment ? make.segment.seconds : file.durationFrames / rate.fps;
          const onTime = app && seconds > 0 ? (/** @type {number} */ time) => partial(time / seconds) : undefined;
          phase(job, make.kind === 'copy' || make.kind === 'remux' || make.kind === 'stem' ? 'copying' : 'encoding');
          /* a clone where the disk makes one (clone.mjs): at once, and no more room taken */
          if (make.kind === 'copy') await cloneFile(make.from, to);
          /* the first picture and every sound, as they are; subtitles and attachments stay behind. HEVC tagged hvc1,
             the one Apple's decoders (剪映 on a Mac) read */
          else if (make.kind === 'remux') await run(['-i', make.from, '-map', '0:v:0', '-map', '0:a?', '-c', 'copy',
            ...(make.hevc ? ['-tag:v', 'hvc1'] : []), '-movflags', '+faststart', to], signal, undefined, onTime);
          else if (make.kind === 'draft-timed-footage') await writeDraftTimedFootage(make, to, signal, run);
          else if (make.kind === 'draft-audio-slice') await run(draftAudioSliceArgs(make, to), signal);
          else if (make.kind === 'stem') await cloneFile(/** @type {string} */ (ownerOf(file).ctx.stems.get(make.role)), to);
          else if (make.kind === 'raster' && macHeic(make.src)) {
            // Chromium cannot decode HEIC. Deliver the same full-resolution PNG the timeline loaded.
            const { ctx } = ownerOf(file);
            const picture = await heicPicture(ctx.root, make.from, signal).catch((error) => {
              signal.throwIfAborted();
              if (diskFull(error)) throw new ExportError('No space left on device.', 507, 'ENOSPC');
              const row = ctx.doc.tracks.flatMap((track) => track.clips).find((clip) => clip.src === make.src);
              const source = clipFile(make.src);
              if (!row || !source) throw new ExportError('The HEIC picture could not be decoded.');
              throw new UnavailableMediaError({ clip: row.id, source, reason: 'unreadable' }, 'Cannot export clip: the HEIC picture could not be decoded.');
            });
            await cloneFile(picture, to);
          } else if (make.kind === 'raster') {
            await lasting(job, signal, async () => {
              if (!raster.browser?.isConnected()) raster.browser = await launch();
              phase(job, 'encoding');
              await rasterize(raster.browser, make.from, make.w, make.h, to);
            });
          } else if (make.kind === 'transcode') {
            const finish = process.platform === 'darwin' ? startMediaCopy('transcode', !!make.segment, copyObserver(job)) : undefined;
            try {
              await transcode(make, to, signal, { video: file.video, premultiplied: Boolean(app), onTime, onEncoder: encoder => update(job, { encoder }) });
              finish?.('made', to);
            } catch (error) {
              finish?.(signal.aborted ? 'cancelled' : 'failed');
              throw error;
            }
            // Full video conversions can retain timecode; use the produced file's metadata, not the original's.
            if (!app && !fcp && !otio && file.video && !make.segment) file.timecode = (await probeSource(to, false, probeSignal)).timecode;
          }
        }, (completed) => {
          // Keep sub-percent motion for progressAt even while the tray shows the same rounded number.
          const progress = bar?.media(completed) ?? Math.floor((0.9 + 0.08 * (completed / others.length)) * 100) / 100;
          if (process.platform !== 'win32' || progress !== job.progress) update(job, { progress });
        });
      } finally {
        await raster.browser?.close();
      }

      update(job, { phase: 'packaging', progress: 0.98 });
      const relocatableXml = xmeml && process.platform === 'darwin' && [...owner.keys()].some((file) => file.job.kind !== 'link');
      const cuts = relocatableXml && several ? cutOnlyXml(timelines.map(t => t.plan)) : null;
      if (relocatableXml) await writeFile(join(staging, RELOCATE_XML), xmemlRelocationCommand(title, final), { mode: 0o755 });
      if ([...owner.keys()].some((f) => f.job.kind === 'draft-audio-slice')) {
        await writeFile(join(staging, 'Audio timing.txt'), timedAudioNotes.join('\n'), 'utf8');
      }
      if (ask.footage === 'source' || cuts) await writeFile(join(staging, 'Original media.txt'), [
        'Original-media editing project', '',
        ask.media === 'link' ? 'Original media is referenced at its existing paths. Keep those files available; relink them if moved.'
          : 'Complete original media is copied into the media folder, without cutting or re-encoding the source videos.',
        ...(relocatableXml ? [`After moving the whole folder to a Mac, run "${RELOCATE_XML}" and import the XML it names.`] : []),
        ...(cuts ? cutOnlyXmlNotes : []),
        'Unprocessed footage on the timeline retains original in/out points, speed and handles.',
        'The target editor must support the original video codecs.',
        'Clips with effects use rendered media for the timeline range, with the complete original video kept separately.', '',
      ].join('\n'), 'utf8');
      if (app) {
        // CapCut stores absolute paths for its copies. The portable draft marker is specific to Jianying.
        if (app === 'capcut' && ask.media !== 'link') await writeFile(join(staging, 'Moving the draft.txt'), capCutMoveNotes.join('\n'), 'utf8');
        /* the project fonts its texts are in, beside its media (the draft names them where it will be) */
        if (textFonts.size) await mkdir(join(staging, 'media', 'fonts'), { recursive: true });
        for (const [from, name] of textFonts) await cloneFile(from, join(staging, 'media', 'fonts', name));
        /* the draft in the one file the app on this computer reads and saves (jianying.mjs draftFile): a copy under
           the other name would stay as exported and bring the draft back so. Several timelines: one draft, each in
           Timelines/<its id>/, the first the draft's own (jianying.mjs) */
        const library = draftLibrary();
        const drafts = timelines.map((t) => ({ t, id: randomUUID().toUpperCase() }));
        /* the subtitles' language: a translation shown alone is in its own; else told from the words (jianying.mjs) */
        const made = drafts.map(({ t, id }) => jianyingDraft(t.plan, { app, name: basename(final), folder: final, root: dir, cues: localCaptions ? [] : t.cues, fonts: t.fonts,
          texts: t.texts, language: t.shown?.bilingual ? null : t.shown?.language, ...(several ? { library, id } : {}) }));
        if (localCaptions) {
          for (const t of timelines) {
            const srt = filmSubtitleSrt(mergedSidecarCues(t.cues));
            if (!srt) continue;
            // Each sequence gets a distinct filename even when its display name collides on this volume.
            const name = several ? safeName(t.name) : title;
            await writeFile(freeFile(staging, name, '.srt'), srt, 'utf8');
          }
        }
        if (draftCover) {
          await writeFile(join(staging, 'draft_cover.jpg'), draftCover);
          made[0].meta.draft_cover = 'draft_cover.jpg';
        }
        await writeFile(join(staging, draftFile()), JSON.stringify(made[0].info), 'utf8');
        await writeFile(join(staging, 'draft_meta_info.json'), JSON.stringify(made[0].meta), 'utf8');
        if (several) {
          for (const [i, { id }] of drafts.entries()) {
            await mkdir(join(staging, 'Timelines', id), { recursive: true });
            await writeFile(join(staging, 'Timelines', id, 'draft_info.json'), JSON.stringify(made[i].info), 'utf8');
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
          const document = otioDocument(plan, { markers, mediaBase: final });
          const copied = [...owner.keys()].some((file) => file.job.kind !== 'link');
          const linkedClock = process.platform === 'darwin' && !copied ? await linkedBlenderClock(document, signal) : undefined;
          const blender = process.platform === 'darwin' && (copied || Boolean(linkedClock));
          if (blender) await confirmBlenderMovieClocks(document, staging, signal);
          await writeFile(join(staging, `${title}.otio`), `${JSON.stringify(document, null, 2)}\n`, 'utf8');
          if (blender) {
            const script = await readFile(new URL('./otio-blender.py', import.meta.url), 'utf8');
            const program = linkedClock ? 'OPENFILM_LINKED_CLOCK = ' + JSON.stringify(linkedClock) + '\n' + script : script;
            await writeFile(join(staging, OPEN_IN_BLENDER), openInBlenderCommand(title, program), { mode: 0o755 });
          }
          const shot = process.platform === 'darwin' && kdenliveCut(plan, Boolean(markers.length || srt));
          const prepare = shot && await matchesKdenliveSource(shot, staged(plan.files[0]), signal);
          if (shot && prepare) {
            const program = await readFile(new URL('./kdenlive-profile.jxa', import.meta.url), 'utf8');
            const delivery = kdenliveDelivery(shot, program);
            await writeFile(join(staging, PREPARE_KDENLIVE), delivery.command, { mode: 0o755 });
            if (delivery.native) await writeFile(join(staging, 'Kdenlive timeline.kdenlive'), delivery.native, 'utf8');
          }
          const nativeMix = process.platform === 'darwin' && await canWriteKdenliveMix(plan, staged, signal);
          if (nativeMix) await writeFile(join(staging, 'Kdenlive timeline.kdenlive'), kdenliveMixXml(plan, markers), 'utf8');
          const mixHelp = nativeMix ? '\nKdenlive: open Kdenlive timeline.kdenlive directly to preserve the source cuts and the WAV track level. Any subtitles are supplied as a separate SRT.\nKdenlive 可直接打开包中的 Kdenlive timeline.kdenlive，保留源剪口与 WAV 音轨音量。字幕作为单独的 SRT 交付。\n' : '';
          const notes = otioNotes(title, markers, placeMarkers(markers, plan), blender) + mixHelp;
          const nativeHelp = prepare ? '\nFor Kdenlive on this Mac, open the .kdenlive file if present. Otherwise run "' + PREPARE_KDENLIVE + '" in Finder and open the resulting .kdenlive project. The full copied original remains editable. Run it again on the receiving Mac after moving the package.\n在这台 Mac 上可直接打开包中的 .kdenlive。若尚未生成，可在访达运行 Prepare Kdenlive project.command，打开生成的 .kdenlive。搬到另一台 Mac 后重新运行该命令。\n' : '';
          await writeFile(join(staging, 'notes.txt'), notes + nativeHelp, 'utf8');
        } else {
          const xml = fcp ? fcpxmlDocument(plan, { cues, mediaBase: final }) : xmemlDocument(plan);
          await writeFile(join(staging, `${title}.${fcp ? 'fcpxml' : 'xml'}`), xml, 'utf8');
        }
      } else {
        /* several: each timeline's subtitles beside it, and one document holding every sequence (FCPXML: one event, a
           project each, the ones only played by others compound clips) */
        for (const t of timelines.filter((x) => x.chosen)) {
          const srt = filmSubtitleSrt(t.cues);
          if (srt) await writeFile(freeFile(staging, `${title} - ${safeName(t.name)}`, '.srt'), srt, 'utf8');
        }
        const xml = fcp ? fcpxmlDocument(timelines.map((t) => ({ timeline: t.plan, cues: t.cues, project: t.chosen })), { name: job.name, mediaBase: final })
          : xmemlDocument(timelines.map((t) => t.plan), { name: job.name });
        await writeFile(join(staging, `${title}.${fcp ? 'fcpxml' : 'xml'}`), xml, 'utf8');
        if (cuts) {
          // The full nested project remains the primary delivery. This ordinary XML references the same original files.
          const folder = 'Cut-only timeline';
          await mkdir(join(staging, folder));
          await writeFile(join(staging, folder, 'Timeline.xml'), cuts, 'utf8');
          await writeFile(join(staging, 'Prepare cut-only XML.command'), xmemlRelocationCommand(folder + '/Timeline', final), { mode: 0o755 });
        }
      }
      if (signal.aborted) throw new Error('cancelled');
      if (!(await readdir(join(staging, 'media'))).length) await rmdir(join(staging, 'media'));
      phase(job, 'saving');
      signal.throwIfAborted();
      await requireDestination(destination);
      if (!await publishFolder(staging, final, signal, process.platform === 'darwin' && !destination ? (undo, moved) => {
        undoPublished.set(job, undo);
        if (moved) ownsStage = false;
      } : undefined)) return false;
      await requireDestination(destination);
      const namesIn = async (/** @type {string} */ folder) => {
        const names = await readdir(folder), all = new Set(names);
        return names.filter((n) => !isCompanion(n, all));
      };
      const media = existsSync(join(final, 'media')) ? (await namesIn(join(final, 'media'))).sort().map((n) => join(final, 'media', n)) : [];
      const first = app ? draftFile() : fcp ? '.fcpxml' : otio ? '.otio' : '.xml';
      const top = (await namesIn(final)).filter((n) => n !== 'media').sort((a, b) => Number(!a.endsWith(first)) - Number(!b.endsWith(first)) || a.localeCompare(b));
      /* the XML (the draft) first: "Show in Finder" shows the first */
      const outputs = [...top.map((n) => join(final, n)), ...media];
      update(job, { out: outputs[0], outputs });
      return true;
    } catch (error) {
      if (!signal.aborted) await requireDestination(destination);
      throw error;
    } finally {
      for (const scratch of scratches) await tidy(scratch);
      if (ownsStage) {
        const cleanup = async () => {
          try { await requireDestination(destination); }
          catch {
            if (stage?.destination.volume) {
              // One small receipt per failed draft; abandoned directories are also swept at the next launch.
              if (disconnectedDrafts.size >= 100) disconnectedDrafts.delete(disconnectedDrafts.keys().next().value ?? '');
              disconnectedDrafts.set(staging, stage);
            }
            return;
          }
          if (!destination || stage && await isOriginalDraftStage(stage)) await tidy(staging);
        };
        if (signal.aborted && destination) void cleanup().catch(() => {});
        else await cleanup();
      }
    }
  }

  /**
   * The project itself (see projectFiles): a zip holding its folder, or the folder, under the name asked for or else
   * the project's. Copied a piece at a time, so its footage can be any size; a link to a file is copied as the file.
   * @param {ExportJob} job @param {string} selected @param {string} dir @param {AbortSignal} signal
   */
  async function exportProject(job, selected, dir, signal) {
    const { root, active } = projectLocation(selected);
    const ask = /** @type {ProjectAsk} */ (job.ask);
    const title = baseName(job.name, ask);
    const files = await projectFiles(root, ask.parts ?? [], resolve(dir), active);
    await checkProjectMedia(root, files, active);
    const total = Math.max(1, files.reduce((n, f) => n + f.size, 0));
    phase(job, (ask.as ?? 'zip') === 'zip' ? 'packaging' : 'copying');
    let told = 0;
    const copied = (/** @type {number} */ bytes) => {
      if (Date.now() - told < 200 && bytes < total) return;
      told = Date.now();
      update(job, { phaseProgress: bytes / total, progress: Math.floor((bytes / total) * 99) / 100 });
    };
    if ((ask.as ?? 'zip') === 'zip') {
      await requireQueuedVolume(await selections.get(job), signal);
      const part = partialOf(join(dir, title + '.zip'), job.id);
      update(job, { packageFolder: dir });
      /** @type {{ proof?: import('./export-volume.mjs').Stage }} */
      const observed = {};
      let occupied = false;
      try {
        await zipProject(part, files.map((f) => ({ name: `${title}/${f.name}`, file: f.file, size: f.size })), signal, copied,
          (name) => { const file = name.slice(title.length + 1); if (job.packageFile !== file) update(job, { packageFile: file, packageFolder: undefined }); },
          (destination) => { volumes.set(job, destination); }, (proof) => { observed.proof = proof; });
        const destination = volumes.get(job) ?? null;
        await requireDestination(destination);
        await clearReconnected(destination);
        phase(job, 'saving');
        await sweep(dir, LEFT.output);
        const out = await publishAvailableFile(part, title, signal);
        await requireDestination(destination);
        update(job, { out, outputs: [out], packageFile: undefined, packageFolder: undefined });
      } catch (error) {
        occupied = /** @type {NodeJS.ErrnoException} */ (error)?.code === 'EEXIST';
        if (observed.proof) disconnectedFiles.set(part, observed.proof);
        if (!signal.aborted) await requireDestination(volumes.get(job) ?? null);
        throw error;
      } finally {
        // Cancellation must not wait for a network filesystem. On a different mount leave the file alone.
        const cleanup = async () => {
          if (occupied || await discardObserved(part)) return;
          await requireDestination(volumes.get(job) ?? null);
          await tidy(part);
          disconnectedFiles.delete(part);
        };
        if (signal.aborted) void cleanup().catch(() => {});
        else await cleanup().catch(() => {});
      }
      return;
    }
    const staging = join(dir, `.${title}.partial-${process.pid}-${job.id}`);
    try {
      let bytes = 0;
      /* its footage as clones where the disk makes them (clone.mjs: at once, no more room taken), a few files at a
         time: a project of web pages is thousands of small files, and each waits on the disk, not the processor */
      await eachLimited(files, COPIES_AT_ONCE, async (f) => {
        if (signal.aborted) throw new Error('cancelled');
        const to = join(staging, ...f.name.split('/'));
        await mkdir(dirname(to), { recursive: true });
        await cloneFile(f.file, to, { size: f.size });
        // Measure what was actually copied. The source may have changed in size since the folder was listed.
        const delivered = await stat(to);
        bytes += delivered.size;
        copied(Math.min(bytes, total));
      });
      await mkdir(staging, { recursive: true });
      phase(job, 'saving');
      const another = nameRetries();
      for (;;) {
        signal.throwIfAborted();
        const final = freeFile(dir, title, '');
        try { if (!await publishFolder(staging, final, signal)) continue; }
        catch (e) { if (another(e)) continue; throw e; }
        update(job, { out: final, outputs: [final], bytes });
        break;
      }
    } finally {
      await tidy(staging);
    }
  }

  /**
   * An export the same as `made` but for its name: `made`'s files, cloned under this one's name beside them (on APFS at
   * once, taking no more room), a sidecar with its file.
   * @param {ExportJob} job @param {ExportJob} made @param {string} dir @param {AbortSignal} signal
   */
  async function cloneOf(job, made, dir, signal) {
    phase(job, 'copying');
    /** @type {string[]} */
    const parts = [];
    try {
      for (const file of made.outputs) {
        signal.throwIfAborted();
        const part = partialOf(join(dir, baseName(job.name, job.ask) + extname(file)), job.id);
        parts.push(part);
        update(job, { out: parts[0], outputs: [...parts] });
        await cloneFile(file, part);
        /* a clone keeps the source date: this export is made now */
        const now = new Date();
        await utimes(part, now, now).catch(() => {});
      }
      // The earlier delivery is a public file. Inspect the staged copy in case it was replaced between jobs.
      if (made.hevcMasterDepth !== undefined) {
        update(job, { hevcMasterDepth: await hevcMasterDepth(parts[0], signal) });
        signal.throwIfAborted();
      }
      await saveMovie(job, dir, parts, signal);
      update(job, { encoder: made.encoder, alpha: made.alpha });
    } finally {
      for (const file of parts) await tidy(file);
    }
  }

  /** @param {ExportJob} job @param {string} folder @param {AbortSignal} signal */
  async function prepareDestination(job, folder, signal) {
    await requireQueuedVolume(await selections.get(job), signal);
    const mount = process.platform === 'darwin' && /^\/Volumes\/[^/]+/.exec(folder)?.[0];
    if (mount) {
      update(job, { phase: 'destination', openingFolder: folder });
      await openExportFolder(folder, mount, signal, true);
      signal.throwIfAborted();
      update(job, { phase: 'preparing', openingFolder: undefined });
    } else {
      await prepareOutputFolder(folder);
    }
    await sweep(folder, LEFT.output);
  }

  async function next() {
    if (running || closing) return;
    /* the oldest waiting: the list is newest first, and exports run in the order asked */
    const job = jobs.findLast((j) => j.status === 'waiting');
    if (!job) return;
    const earliest = preparing.keys().next().value;
    if (earliest !== undefined && earliest < /** @type {number} */ (orderOf.get(job))) return;
    running = true;
    /** @type {() => void} */
    let finished = () => {};
    idle = new Promise((r) => { finished = () => r(undefined); });
    const { root, folder, abort, twin, timeline, films, media } = /** @type {NonNullable<ReturnType<typeof work.get>>} */ (work.get(job.id));
    const resumeProxies = process.platform === 'win32' && !previews.has(job) && ['video', 'gif', 'nle'].includes(job.kind)
      ? deferOptionalProxies() : null;
    /** @type {ReturnType<typeof prepareWindowsVideo>} */
    let video;
    try {
      if (process.platform === 'darwin' || process.platform === 'win32') {
        // Capture the operating system's free-memory bytes at dequeue. The render budget below is a separate estimate.
        try { drawnOf.set(job, { ...drawnOf.get(job), freeMemoryAtStartBytes: freemem() }); } catch { /* optional diagnostic */ }
      }
      update(job, { status: 'running', phase: 'preparing', startedAt: Date.now() });
      // The ZIP worker opens its destination. Opening an unapproved volume on this process would block cancellation.
      if (!(job.ask.kind === 'project' && (job.ask.as ?? 'zip') === 'zip')) {
        const choosesDrafts = process.platform === 'darwin' && job.ask.kind === 'nle'
          && (job.ask.format === 'jianying' || job.ask.format === 'capcut');
        if (!choosesDrafts) await prepareDestination(job, folder, abort.signal);
        await Promise.all([sweep(join(root, '.openfilm', 'cache', 'export'), LEFT.scratch),
          sweep(join(root, '.openfilm', 'cache', 'render'), LEFT.parts), sweep(join(root, '.openfilm', 'cache', 'seek'), LEFT.copy)]);
      }
      abort.signal.throwIfAborted();
      const kind = job.ask.kind;
      /* the same export as one made just before it (asked together), but for its name: that one's files, cloned */
      const made = twin ? jobs.find((j) => j.id === twin && j.status === 'done' && j.outputs.length) : undefined;
      /* The desktop may still be installing its tools. These need them for encoding or probing sources. */
      if (!made && waitForFfmpeg && ['video', 'gif', 'audio', 'nle', 'media'].includes(kind)) await waitForFfmpeg(abort.signal);
      // The audio mix and editable timeline also open the project in the headless shell.
      // A finished twin, a project package or a subtitle file does not need that browser.
      if (!made && (process.platform === 'darwin' || process.platform === 'win32') && ['video', 'gif', 'audio', 'nle', 'stills', 'poster', 'slides'].includes(kind)) {
        const ready = waitForHeadlessInstallation(abort.signal);
        try {
          if (process.platform === 'win32' && kind === 'video' && !media) video = prepareWindowsVideo(job, abort.signal, timeline);
        } finally {
          // Installation failure still takes precedence over export preparation.
          await ready;
        }
      }
      if (made) await cloneOf(job, made, folder, abort.signal);
      else if (media) await exportMedia(job, root, folder, abort.signal, media);
      else if (kind === 'video') await exportVideo(job, root, folder, abort.signal, timeline, video);
      else if (kind === 'gif') await exportGif(job, root, folder, abort.signal, timeline);
      else if (kind === 'audio') await exportSound(job, root, folder, abort.signal, timeline);
      else if (kind === 'subtitles') await exportSubtitles(job, root, folder, abort.signal, timeline);
      else if (kind === 'slides') await exportSlides(job, root, folder, abort.signal, timeline);
      else if (kind === 'nle') {
        // The package's absolute media links are built for its final name. If another export won
        // that name during the build, generate those links against the next available folder.
        while (!await exportNle(job, root, folder, abort.signal, timeline, films)) abort.signal.throwIfAborted();
      }
      else if (kind === 'project') await exportProject(job, root, folder, abort.signal);
      else await exportStills(job, root, folder, abort.signal, timeline);
      if (abort.signal.aborted) throw new Error('cancelled');
      const bytes = job.bytes ?? job.outputs.reduce((n, f) => n + (existsSync(f) ? statSync(f).size : 0), 0);
      /* written into the project's folder, it is no part of the project's next export (exported.mjs, #707) */
      if (!previews.has(job)) await noteExported(root, job.outputs);
      update(job, { status: 'done', progress: 1, phase: null, etaMs: null, bytes, finishedAt: Date.now() });
    } catch (e) {
      const failedPhase = job.phase ?? 'preparing';
      /* what a cancelled or failed export left half written is not an export */
      const partials = [...job.outputs];
      const removePartials = async () => {
        await requireDestination(volumes.get(job) ?? null);
        for (const f of partials) {
          if (await discardObserved(f)) continue;
          await rm(f, { force: true }).catch(() => {});
        }
      };
      const undo = undoPublished.get(job);
      if (undo) await undo().catch(() => {});
      else if (partials.length) {
        if (abort.signal.aborted && volumes.has(job)) void removePartials().catch(() => {});
        else await removePartials().catch(() => {});
      }
      const ended = { phase: null, audioPhase: null, openingFolder: undefined, packageFile: undefined, packageFolder: undefined, etaMs: null, outputs: [], out: undefined, finishedAt: Date.now() };
      const unavailable = e instanceof UnavailableMediaError ? e.detail
        : process.platform === 'darwin' && job.ask.kind === 'video' && !job.ask.clip && !abort.signal.aborted
          ? await missingLinkedVideo(e, root, timeline).catch(() => undefined) : undefined;
      const said = e instanceof Error ? e.message : String(e);
      /* a full disk, short memory and graphics that stopped answering are the person's to fix, said plainly (in
         ffmpeg's words it is lines of its own; graphics stuck in every way a browser draws: host.mjs GraphicsStuck) */
      const full = diskFull(e);
      const lowMemory = /** @type {{ code?: string }} */ (e)?.code === 'EXPORT_MEMORY_LOW';
      const graphicsStuck = /** @type {{ code?: string }} */ (e)?.code === 'EXPORT_GRAPHICS_STUCK';
      const error = full ? 'the disk is full: free up some space, then export again'
        : lowMemory ? 'this computer is out of memory: close some apps, or lower the resolution, then export again'
        : graphicsStuck ? 'the graphics stopped answering as the export got ready: update the graphics driver, then export again' : said;
      const probeFailure = e instanceof UnavailableMediaError ? e.probeFailure : undefined;
      // Resolve the worker's clip ID against the queued snapshot, never a changed project or an error string.
      let pageReadyFailure = e instanceof ClipPageReadyError ? e.detail : undefined;
      if (e instanceof FrameError && e.pageReadyClip !== undefined && timeline && job.ask.kind === 'video' && !job.ask.clip) {
        const clip = readFilmFile(timeline).doc?.tracks.flatMap(track => track.clips).find(row => row.id === e.pageReadyClip);
        if (clip && kindOf(clip) === 'page') pageReadyFailure = pageReadyDetail(clip, e);
      }
      update(job, abort.signal.aborted ? { ...ended, status: 'cancelled' } : { ...ended, status: 'failed', error,
        ...(e instanceof OutputFolderError ? { destinationAccess: e.reason } : {}),
        ...(full ? { diskFull: true } : {}), ...(lowMemory ? { lowMemory } : {}), ...(graphicsStuck ? { graphicsStuck } : {}),
        ...(e instanceof MissingAudioTrackError ? { missingAudioTrack: e.detail } : {}),
        ...(unavailable ? { unavailableMedia: unavailable } : {}),
        ...(probeFailure ? { probeFailure } : {}),
        ...(e instanceof CaptionSourceError ? { captionSourceFailure: e.detail } : {}),
        ...(e instanceof MissingProjectFilesError ? { missingProjectFiles: e.files } : {}),
        ...(e instanceof TimelineContentError ? { timelineFailure: e.reason } : {}),
        ...(pageReadyFailure ? { pageReadyFailure } : {}),
        ...(e instanceof NleRendererClipError ? { rendererClipFailure: e.detail } : {}),
        ...(job.ask.kind === 'video' && !job.ask.clip && e instanceof PageFrameError && e.pageFrameFailure
          ? { pageFrameFailure: e.pageFrameFailure } : {}) });
      if (!abort.signal.aborted) recordProblem({ area: 'export', step: job.ask.kind, what: said, project: root,
        stderr: probeFailure?.stderr, stdoutTail: probeFailure?.stdoutTail,
        code: full ? 'ENOSPC' : /** @type {{ code?: string }} */ (e)?.code ?? `export-${failedPhase}` });
    } finally {
      video?.worker?.discard();
      resumeProxies?.();
      undoPublished.delete(job);
      if (!previews.has(job)) exportLog(job, phasesOf.get(job) ?? [], undefined, drawnOf.get(job));
      work.delete(job.id);
      running = false;
      finished();
      next();
    }
  }

  /** @type {WeakMap<ExportJob, string>} the folder each export was asked to go to, kept after it ends (againAsk) */
  const folders = new WeakMap();

  /**
   * @param {{ id: string, name: string, path: string }} project @param {ExportAsk} ask @param {string} folder @param {string} [twin] @param {string} [timeline]
   * @param {NleTimelineAsk[]} [films] @param {number} [order] @param {ReturnType<typeof queuedVolume>} [selected] @param {(job: ExportJob) => void} [preview] @param {FilmClip} [media]
   */
  function queue(project, ask, folder, twin, timeline, films, order = ++received, selected = queuedVolume(folder), preview, media) {
    /** @type {ExportJob} */
    const job = {
      id: randomBytes(6).toString('hex'), project: project.id, name: project.name, label: ask.label ?? '', kind: ask.kind, ask,
      // Project backups and source copies read files directly. A Community video can also be an index page with no film.
      ...(ask.kind !== 'media' && (timeline !== undefined || films) ? { timelineCaptured: true } : {}),
      status: 'waiting', progress: 0, phase: null, phaseAt: null, phaseProgress: null, audioPhase: null, framesDone: 0, framesTotal: 0, rate: 0, etaMs: null, encoder: null,
      outputs: [], bytes: null, alpha: null, at: Date.now(), startedAt: null, finishedAt: null,
    };
    // The compatibility API can return immediately and a waiting job may be cancelled before dispatch.
    selected.catch(() => {});
    selections.set(job, selected);
    orderOf.set(job, order);
    const index = jobs.findIndex((other) => /** @type {number} */ (orderOf.get(other)) <= order);
    jobs.splice(index < 0 ? jobs.length : index, 0, job);
    work.set(job.id, { root: project.path, folder, abort: new AbortController(), twin, timeline, films, media });
    folders.set(job, folder);
    if (preview) previews.set(job, preview);
    else onChange({ ...job, outputs: [] });
    return job;
  }

  /** @param {ExportJob} job */
  function cancelWaiting(job) {
    work.delete(job.id);
    update(job, { status: 'cancelled', finishedAt: Date.now() });
    if (!previews.has(job) && (process.platform === 'darwin' || process.platform === 'win32')) exportLog(job, []);
  }

  return {
    /**
     * The desktop/Studio HTTP entry. Read each selected film once before accepting any of the batch.
     * The next project can be admitted and cancelled while this disk is slow; dispatch keeps request order.
     * @param {{ id: string, name: string, path: string }} project
     * @param {{ jobs?: unknown, folder?: unknown, filmRev?: string }} body @param {ExportTimelines} [more] @param {{ single?: boolean, allowIndexPage?: boolean }} [options]
     */
    async submit(project, body, more = {}, { single = false, allowIndexPage = false } = {}) {
      const asks = checkedJobs(body?.jobs);
      const folder = folderOf(body.folder);
      if (closing) throw new ExportError('Studio is closing', 503);
      const order = ++received;
      const abort = new AbortController();
      preparing.set(order, { project: project.id, abort });
      /** @type {ExportSubmission} */
      const submission = { order, texts: new Map(), asks, folder };
      try {
        submission.selected = await queuedVolume(folder, abort.signal);
        /** @type {Map<string, string>} selected film paths and their display names, in timeline order */
        const paths = new Map();
        if (asks.some((ask) => ask.kind !== 'project')) paths.set(project.path, project.name);
        const selected = new Set(asks.flatMap((ask) => ask.kind === 'nle' ? ask.timelines ?? [] : []));
        for (const film of more.timelines ?? []) if (selected.has(film.id)) paths.set(film.path, film.name);
        const rev = typeof body.filmRev === 'string' ? body.filmRev : undefined;
        // A batch reads its timelines in order. An unrelated request may use the other slot.
        for (const [root, name] of paths) {
          const text = await readSnapshot(root, root === project.path ? rev : undefined, abort.signal);
          if (text === undefined) {
            if (root === project.path && allowIndexPage) continue; // Community can render an index.html before the project has a film.
            if (root === project.path) throw new ExportError('This project has no film yet: start one in the edit.', 409, 'no-film');
            throw new ExportError(`the timeline "${name}" has no film yet`, 409);
          }
          submission.texts.set(root, text);
        }
        if (closing) throw new ExportError('Studio is closing', 503);
        return single ? [this.start(project, asks[0], { folder }, submission)] : this.startAll(project, body, more, submission);
      } finally {
        preparing.delete(order);
        next();
      }
    },
    /** Queue an export of the project at `root`. @param {{ id: string, name: string, path: string }} project @param {ExportAsk} ask @param {{ folder?: string }} [where] @param {ExportSubmission} [submission] */
    start(project, ask, where = {}, submission = undefined) {
      ask = submission?.asks[0] ?? checked(ask);
      const timeline = ask.kind === 'project' ? undefined : timelineForQueue(project.path, undefined, submission);
      const media = ask.kind === 'media' ? mediaClip(mediaClipsOf(timeline), ask.clip) : undefined;
      const folder = submission?.folder ?? folderOf(where.folder);
      const selected = submission ? Promise.resolve(submission.selected ?? null) : queuedVolume(folder);
      const queued = { ...queue(project, ask, folder, undefined, timeline, undefined, submission?.order, selected, undefined, media) };
      next();
      return queued;
    },
    /**
     * Queue several exports at once (`{ jobs: [ask…], folder? }`): all of them, or, when one is wrong, none. An editing
     * project of several timelines (NleAsk `timelines`) takes them from `more.timelines`, the project's every one in
     * its order (each with the id of the project it is opened as), and is named `more.name`, the whole project's.
     * @param {{ id: string, name: string, path: string }} project @param {{ jobs?: unknown, folder?: unknown, filmRev?: string }} body
     * @param {ExportTimelines} [more] @param {ExportSubmission} [submission]
     */
    startAll(project, body, more = {}, submission = undefined) {
      /* Up to 100 selected stretches for each of the destinations a single export could already queue. */
      const asks = submission?.asks ?? checkedJobs(body?.jobs);
      const folder = submission?.folder ?? folderOf(body.folder);
      const rev = typeof body.filmRev === 'string' ? body.filmRev : undefined;
      const timeline = asks.some((ask) => ask.kind !== 'project') ? timelineForQueue(project.path, rev, submission) : undefined;
      const sourceClips = asks.some((ask) => ask.kind === 'media') ? mediaClipsOf(timeline) : null;
      const media = asks.map((ask) => ask.kind === 'media' && sourceClips ? mediaClip(sourceClips, ask.clip) : undefined);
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
          if (chosen) film.text = shown ? timeline : timelineForQueue(t.path, undefined, submission);
          if (chosen && film.text === undefined) throw new ExportError(`the timeline "${t.name}" has no film yet`, 409);
          return film;
        });
      };
      const films = asks.map(filmsOf);
      /* asks the same but for their name (platforms that take the same frame, size and rate: 抖音, 快手, 视频号) are
         drawn once, and the others get that one's files */
      /** @type {Map<string, string>} */
      const first = new Map();
      const selected = submission ? Promise.resolve(submission.selected ?? null) : queuedVolume(folder);
      const queued = asks.map((ask, i) => {
        const { preset, label, ...rest } = /** @type {ExportAsk & { preset?: string }} */ (ask);
        const same = ask.kind === 'video' || ask.kind === 'gif' ? JSON.stringify(rest, Object.keys(rest).sort()) : null;
        const several = films[i];
        const job = several ? queue({ ...project, name: more.name ?? project.name }, ask, folder, undefined, undefined, several, submission?.order, selected)
          : queue(project, ask, folder, same ? first.get(same) : undefined, ask.kind === 'project' ? undefined : timeline, undefined, submission?.order, selected, undefined, media[i]);
        if (same && !first.has(same)) first.set(same, job.id);
        return { ...job };
      });
      next();
      return queued;
    },
    /**
     * Render just the requested selection for the export dialog. The caller owns the response;
     * cancelling a disconnected client stops queued or running work and removes the temporary movie.
     * @param {{id: string, name: string, path: string}} project @param {VideoAsk & { range?: [number, number], ranges?: [number, number][] }} request
     * @param {string | undefined} revision @param {AbortSignal} signal
     * @param {(file: string) => Promise<void>} consume
     */
    async selectionPreview(project, request, revision, signal, consume) {
      if (request?.kind !== 'video' || !request.range || request.ranges || request.clip) throw new ExportError('Choose one video range to preview.');
      // Keep the chosen framing, output clock, grade, captions, cover and audio mix. This is a
      // screen-size H.264 preview; ancillary deliveries and the final codec/bit budget are unrelated.
      const { range, fps, frame, fill, audio, captions: pictureCaptions, burnSubtitles, loudness, cover, samples, shutter } = request;
      const ask = checked({ kind: 'video', codec: 'h264', quality: 'high', shortEdge: Math.min(request.shortEdge ?? 640, 640),
        range, fps, frame, fill, audio, encoderMode: request.encoderMode, hardware: request.hardware, ...(pictureCaptions === undefined ? {} : { captions: pictureCaptions }),
        ...(burnSubtitles === undefined ? {} : { burnSubtitles }), ...(loudness === undefined ? {} : { loudness }),
        ...(cover === undefined ? {} : { cover }), ...(samples === undefined ? {} : { samples }), ...(shutter === undefined ? {} : { shutter }) });
      return this.temporaryVideo(project, () => ask, revision, signal, consume);
    },
    /**
     * A private movie for one request. The preview and screening use the same queue, snapshot and cleanup.
     * @param {{id: string, name: string, path: string}} project @param {(timeline: string) => ExportAsk} settings
     * @param {string | undefined} revision @param {AbortSignal} signal
     * @param {(file: string) => Promise<void>} consume @param {(fraction: number) => void} [progress]
     */
    async temporaryVideo(project, settings, revision, signal, consume, progress) {
      if (closing) throw new ExportError('Studio is closing', 503);
      signal.throwIfAborted();
      const order = ++received;
      const control = new AbortController();
      const active = AbortSignal.any([signal, control.signal]);
      preparing.set(order, { project: project.id, abort: control });
      /* until its file was used too: the upload of a screening is work as its render is */
      temporaries.add(order);
      if (progress) onTemporary(project, String(order), true);
      /** @type {ExportJob | undefined} */
      let job;
      /** @type {string | undefined} */
      let dir;
      const cancel = () => {
        if (job) this.cancel(job.id);
        else if (preparing.delete(order)) next();
      };
      active.addEventListener('abort', cancel, { once: true });
      try {
        const timeline = await readSnapshot(project.path, revision, active);
        if (timeline === undefined) throw new ExportError('This project has no film yet.', 409, 'no-film');
        active.throwIfAborted();
        const ask = checked(settings(timeline));
        if (ask.kind !== 'video') throw new ExportError('Choose a video.');
        dir = await mkdtemp(join(tmpdir(), 'openfilm-selection-'));
        active.throwIfAborted();
        const folder = dir;
        const completed = new Promise(/** @param {(job: ExportJob) => void} resolve */ (resolve) => {
          job = queue(project, ask, folder, undefined, timeline, undefined, order, undefined, (current) => {
            if (current.status === 'waiting' || current.status === 'running') progress?.(current.progress);
            else resolve(current);
          });
        });
        preparing.delete(order);
        next();
        const result = await completed;
        active.throwIfAborted();
        if (result.status !== 'done' || !result.outputs[0]) throw new ExportError(result.error || 'The selection preview stopped.', 422);
        await consume(result.outputs[0]);
      } finally {
        active.removeEventListener('abort', cancel);
        preparing.delete(order);
        if (job) { const slot = jobs.indexOf(job); if (slot >= 0) jobs.splice(slot, 1); }
        /* never in place of the result: a file still held (Windows) is tried again, then left to the temporary folder */
        if (dir) await tidy(dir);
        temporaries.delete(order);
        if (progress) onTemporary(project, String(order), false);
        next();
      }
    },
    /** The exports of a project, newest first (those of this launch). */
    list: (/** @type {string} */ projectId) => jobs.filter((j) => j.project === projectId && !previews.has(j)).map((j) => ({ ...j, outputs: [...j.outputs] })),
    /**
     * A failed export of the project's (this launch's), to be asked again as it was: its ask and the folder it went to,
     * so the same file is made and it goes on from the parts it finished (renderTo's resumeAs). `againAs`: the export it
     * was already asked again as. Null for one that did not fail, or is not known here.
     * @param {string} projectId @param {string} id @returns {{ ask: ExportAsk, folder: string, againAs?: string } | null}
     */
    againAsk(projectId, id) {
      const job = jobs.find((j) => j.id === id && j.project === projectId && !previews.has(j));
      const folder = job && folders.get(job);
      if (!job || job.status !== 'failed' || folder === undefined) return null;
      return { ask: job.ask, folder, ...(job.againAs ? { againAs: job.againAs } : {}) };
    },
    /** The failed export `id` was asked again as `again`: its pages stop offering to. @param {string} id @param {string} again */
    askedAgain(id, again) {
      const job = jobs.find((j) => j.id === id);
      if (job) update(job, { againAs: again });
    },
    /** Cancel a waiting or running export. */
    cancel(/** @type {string} */ id) {
      const job = jobs.find((j) => j.id === id);
      if (!job) throw new ExportError('no such export', 404);
      if (job.status === 'waiting') { cancelWaiting(job); return; }
      const running = work.get(id);
      if (!running || running.abort.signal.aborted) return;
      /* said at once: stopping a render takes a moment (its browsers and encoders closing) */
      update(job, { cancelling: true, etaMs: null });
      running.abort.abort();
    },
    /** The dialog reads the caption count and track type together. */
    async captionInfo(/** @type {string} */ root) {
      try {
        const info = await captions(root);
        return { subtitles: filmSubtitleShown(info.cues, info.style).filter((cue) => cue.durMs > 0 && cue.text.trim()).length,
          captionTracks: Boolean(info.tracks) };
      } catch (error) {
        // An unavailable source still has a track. Its count is unknown, not zero.
        if (error instanceof CaptionSourceError) return { subtitles: null, captionTracks: true, captionSourceFailure: error.detail };
        return { subtitles: 0, captionTracks: false };
      }
    },
    /** @param {string} project @param {string} id */
    seeking(project, id) {
      const job = jobs.find(j => j.id === id && j.project === project && j.status === 'running');
      if (job) seekHints.get(job)?.();
    },
    /** Whether an export is being prepared, waiting or running. @param {string} [id] */
    busy: (id) => id === undefined ? preparing.size > 0 || work.size > 0 || temporaries.size > 0
      : [...preparing.values()].some((request) => request.project === id)
        || jobs.some((job) => job.project === id && (job.status === 'waiting' || job.status === 'running')),
    /**
     * Stop everything (Studio is closing): what waits is cancelled, what runs stops. Resolves once the running export has
     * cleaned up after itself (its half-made files gone), or after STOP_WAIT_MS.
     */
    stopAll() {
      closing = true;
      for (const { abort } of preparing.values()) abort.abort();
      for (const job of jobs) {
        if (job.status === 'waiting') {
          cancelWaiting(job);
        } else {
          work.get(job.id)?.abort.abort(job.kind === 'video' ? STUDIO_SHUTDOWN : undefined);
        }
      }
      return Promise.race([idle, new Promise((r) => { setTimeout(r, STOP_WAIT_MS).unref(); })]);
    },
  };
}

function startVideoWorker() {
  const child = startRenderWorker([], ['ignore', 'inherit', 'pipe', 'ipc']);
  /* before it is told what to render, so every browser and encoder it starts starts below too */
  below(child);
  return child;
}

/**
 * render (plugins/film/lib/render.mjs) in a process of its own (render-worker.mjs), as an editor's export runs apart from the editor:
 * what breaks in its browsers or encoders ends that export, said in its error, and never Studio. Same arguments and
 * result as render; `signal` asks it to stop, and it is ended if it has not after a few seconds.
 * @param {string[]} args @param {Record<string, any>} opts @param {ReturnType<typeof prepareRenderWorker>} [prepared]
 * @returns {Promise<{ out: string, encoder: string, lines: string[], drawing?: Record<string, number>, ranges?: [number, number][] }>}
 */
function render(args, opts, prepared) {
  const { signal, onProgress, onPrepare, onSoftware, onEncoder, onPhase, onAudioPhase, onChunkRoute, onMediaCopy, onWorkerLimit, onKept, onSeekHint, ...rest } = opts;
  return new Promise((done, fail) => {
    if (signal?.aborted) return fail(new Error('cancelled'));
    const child = prepared?.take() ?? startVideoWorker();
    if (process.platform === 'win32') onSeekHint?.(() => {
      if (child.connected && !signal?.aborted) child.send({ type: 'seeking' }, () => {});
    });
    let said = '';
    child.stderr?.on('data', (d) => { said = (said + d).slice(-4000); process.stderr.write(d); });
    let settled = false;
    /** @param {() => void} end */
    const settle = (end) => { if (settled) return; settled = true; onSeekHint?.(null); signal?.removeEventListener('abort', cancel); end(); };
    function cancel() {
      if (child.connected) child.send({ type: rest.resumeAs && signal.reason === STUDIO_SHUTDOWN ? STUDIO_SHUTDOWN : 'cancel' });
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
      else if (m?.type === 'workerLimit') onWorkerLimit?.(m.limit);
      else if (m?.type === 'kept') onKept?.(m.frames, m.folder);
      else if (m?.type === 'mediaCopy') onMediaCopy?.(m.event);
      else if (m?.type === 'chunkRoute') onChunkRoute?.(m.segment);
      else if (m?.type === 'done') settle(() => done(m.result));
      else if (m?.type === 'failed') settle(() => fail(renderFailure(m)));
    });
    child.on('error', (e) => settle(() => fail(e)));
    // Windows may report process exit before the last IPC message. Wait for the pipes
    // to drain so the worker's actual result wins. A silent exit is still a failure.
    child.on(process.platform === 'win32' ? 'close' : 'exit', (code, sig) => settle(() => {
      fail(signal?.aborted ? new Error('cancelled') : rendererStopped(said, code, sig));
    }));
    child.send({ args, opts: { ...rest, traceRoutes: !!onChunkRoute }, browserCheck: verifiedWindowsBrowser() });
  });
}

/**
 * Renders in one process of their own (render-worker.mjs `--pool`) that share its browsers: an editing project's
 * pages, drawn several at once and page after page, start a browser once rather than for each page. `render` takes
 * render's arguments and gives its result, as the one-shot render does; `close` ends the process and every browser
 * (after the last page, or on cancel). A process that dies fails every render still in it, each to be drawn again in
 * another (`ended`).
 */
function drawer() {
  const child = startRenderWorker(['--pool'], ['ignore', 'inherit', 'pipe', 'ipc']);
  below(child);
  let said = '';
  child.stderr?.on('data', (d) => { said = (said + d).slice(-4000); process.stderr.write(d); });
  /** @type {Map<string, { onKept?: (frames: number, folder: string) => void, onWorkerLimit?: (limit: number) => void, onMediaCopy?: (event: MediaCopyEvent) => void, onChunkRoute?: (event: ChunkRouteEvent | null) => void, onProgress?: (done: number, total: number) => void, onPrepare?: (k: number) => void, onEncoder?: (encoder: string) => void, done: (r: any) => void, fail: (e: Error) => void, signal?: AbortSignal }>} */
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
    else if (m.type === 'workerLimit') job.onWorkerLimit?.(m.limit);
    else if (m.type === 'kept') job.onKept?.(m.frames, m.folder);
    else if (m.type === 'mediaCopy') job.onMediaCopy?.(m.event);
    else if (m.type === 'chunkRoute') job.onChunkRoute?.(m.segment);
    else if (m.type === 'done' || m.type === 'failed') {
      jobs.delete(m.id);
      if (m.type === 'done') job.done(m.result);
      else if (job.signal?.aborted) job.fail(new Error('cancelled'));
      else job.fail(renderFailure(m));
    }
  });
  const end = (/** @type {Error} */ e) => {
    gone ??= e;
    for (const [id, job] of jobs) { jobs.delete(id); job.fail(job.signal?.aborted ? new Error('cancelled') : e); }
  };
  child.on('error', end);
  child.on('exit', (code, sig) => {
    /* whichever of the renders in it ended it, the others may go well in another */
    const error = rendererStopped(said, code, sig);
    if (error.failure === 'other') error.failure = 'passing';
    end(error);
  });
  return {
    ended: () => gone !== null,
    /** @param {string[]} args @param {Record<string, any>} opts @returns {Promise<{ out: string, encoder: string, clear?: boolean, heldFrames?: number, layerAlpha?: FinishedPage['read'], gpu?: { renderer: string, switches: string[] }, drawing?: Record<string, number>, dependencies?: string[], dependencySignatures?: [string, string][], cacheable?: boolean, lines: string[] }>} */
    render(args, opts) {
      const { signal, onProgress, onPrepare, onEncoder, onChunkRoute, onMediaCopy, onWorkerLimit, onKept, ...rest } = opts;
      return new Promise((done, fail) => {
        if (signal?.aborted) return fail(new Error('cancelled'));
        if (gone) return fail(gone);
        const id = String(++next);
        const cancel = () => { if (child.connected) child.send({ type: 'cancel', id }); };
        signal?.addEventListener('abort', cancel, { once: true });
        const off = () => signal?.removeEventListener('abort', cancel);
        jobs.set(id, { onProgress, onPrepare, onEncoder, onChunkRoute, onMediaCopy, onWorkerLimit, onKept, signal, done: (r) => { off(); done(r); }, fail: (e) => { off(); fail(e); } });
        child.send({ type: 'render', id, args, opts: { ...rest, traceRoutes: !!onChunkRoute } });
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
