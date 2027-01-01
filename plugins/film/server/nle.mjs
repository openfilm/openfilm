// @ts-check
/**
 * The film for an editing program: its timeline as a table, then as xmeml v4 (Final Cut Pro 7 XML), which Premiere
 * Pro (File › Import) and DaVinci Resolve (File › Import › Timeline) both open without a plug-in. exports.mjs makes the
 * files the table asks for; this file only plans and writes XML, so the plan can be checked on its own: a timeline
 * one frame off is a gap in the editor, and only the table shows where.
 *
 * The rules:
 *   · Frames: a clip starts at round(at × fps) and ends at round(end × fps). Two clips back to back compute the same
 *     number for the cut, so there is never a one-frame gap.
 *   · Tracks reversed: film.html's first track is on top; xmeml's V1 is at the bottom. Clips overlapping on one track
 *     are spread over several (an editor's track shows one clip a frame).
 *   · A web page (a motion graphic) is always rendered: a full-frame MOV with alpha (`alpha`: ProRes 4444 or PNG;
 *     footage with alpha that has to be converted is written the same way), its placement in the
 *     picture. Footage and stills come as they are, placed with Basic Motion (uniform scale and a move), fitted in
 *     their box or filling it (`object-fit` contain or cover, where `object-position` puts them); what Basic Motion
 *     can't say (a rotation, a speed change, an unknown size, a fill its box cuts inside the frame) is rendered too:
 *     rather less to adjust than a picture in the wrong place. A style that only says what CSS does anyway
 *     (`object-fit: contain`, `opacity: 1`) is no look of its own.
 *   · Sound comes as clips (each its own, with its level, footage's sound linked to its picture) on footage, voice,
 *     sound-effect and music tracks, or as those four mixed stems. FCPXML clips instead retain their source rows.
 *   · A hidden track's clips and a muted track's sounds are not dropped: they come disabled, one click from back on.
 *   · Fades (film.html `overrides`' `fade`): a picture that fades is, for Premiere Pro and DaVinci Resolve, its file with
 *     Opacity keyframes (#601), and for 剪映 and CapCut its file with the app's alpha keyframes; Final Cut Pro and the
 *     .otio get it rendered, its fades in its alpha. A sound that
 *     fades comes as a WAV of its own part, from its first frame, with Audio Levels keyframes for its ramps (counted
 *     from the file's start, which is the clip's, so editors that count keyframes from either agree). A sound's volume
 *     over its time (the `overrides`' `volume`) is keyframes too, on the same Audio Levels, its fades on top: at each of
 *     its points and a few steps between two (each editor goes straight from one keyframe to the next its own way,
 *     the film's line bends), so it is heard within a fraction of a dB as the film has it; 剪映 gets its own volume
 *     keyframes (`volumeKeys`) and its own fades.
 *   · Automatic exports keep complete source videos and convert formats that need it. Effects that cannot be
 *     carried over as settings are drawn for the used range; the complete footage is still available.
 *   · Footage drawn so (`originals`: Premiere Pro and DaVinci Resolve's XML) has its original on a track just under the
 *     drawing, as a VFX shot sits over its plate: the same cut, speed and place, its handles, its sound linked to it,
 *     the track switched off. The timeline looks as the film does; the original track switched on (the drawing's off)
 *     is footage to cut and grade in the editor (2026-11-30: a person found the video re-encoded in Premiere, with nothing to cut it from).
 */
import { spawn } from 'node:child_process';
import { parseFfprobeJson, FfprobeParseError, ffprobeOutputTail } from 'openfilm/kernel/ffprobe-json';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MEDIA_END_TOLERANCE, clipKind, declarations, levelAt, pictureRect, soundRole } from '../lib/film-doc.mjs';
import { exactRate } from '../lib/rate.mjs';
import { macHeic } from '../lib/media-kind.mjs';
import { cssRules } from '../lib/captions.mjs';
import { draftAudioSlice } from './draft-audio-slice.mjs';
import { draftTimedRange } from './draft-timed-footage.mjs';

/**
 * @typedef {import('../lib/film-doc.mjs').FilmBox} FilmBox
 * @typedef {{ color_primaries?: string, color_transfer?: string, color_space?: string, color_range?: string }} VideoColor
 * @typedef {{ w?: number, h?: number, duration?: number, fps?: number, hasVideo?: boolean, hasAudio?: boolean,
 *   channels?: number, sampleRate?: number, audioCodec?: string, timedSourceTicks?: number, alpha?: boolean, timecode?: NleTimecode, sounds?: number,
 *   mp4Copy?: 'h264' | 'hevc', draftH264?: VideoColor, probeError?: { kind: 'spawn' | 'exit' | 'parse', detail?: string, stderr?: string, stdoutTail?: string } }} SourceFacts
 *   `mp4Copy`: its picture (H.264 or HEVC, said here) and every sound (AAC or MP3 at 16 kHz or above) go into an MP4 as they are, without encoding
 *   `draftH264`: source color tags for VP9 footage a draft can convert to 8-bit H.264 at its original size
 *   `sounds`: how many sounds the file holds, when more than one (film.html's #track= names one)
 * @typedef {{ opacity: number, rotation: number, exactPixels?: boolean, rectangle?: { left: number, top: number, right: number, bottom: number } }} DraftClipLook
 * @typedef {{ id: string, kind: 'page' | 'video' | 'still', src: string, path: string, at: number, end: number,
 *   from: number, writtenFrom?: number, timedAudio?: string, to?: number, speed: number, curve?: [number, number][], reverse?: boolean, paced?: boolean, box?: FilmBox, track: number, hidden: boolean, styled?: boolean, faded?: boolean, fade?: [number, number],
 *   facts: SourceFacts | null, draftLook?: DraftClipLook, draftMotion?: DraftMotion, animationTiming?: { durations: number[], delays: number[] },
 *   fit?: string, position?: string, nested?: NestedTimeline }} NlePicture
 *   A picture clip: its film seconds [at, end), its source from `from` at `speed` (its average, when its speed changes
 *   along `curve`: no editor has that, so it is drawn); `paced`: its frames are made for the speed it plays at (the ones
 *   in between, a shutter's smear), so it is drawn as it plays, not at its file's own speed; `facts` its file's (w × h as the
 *   browser shows it), null for a page; `fit` and `position` its `object-fit` and `object-position` as the browser
 *   computes them (contain, centered, when not said); `draftMotion` its place, size, turn and opacity as a draft's
 *   editor has them (draft-pictures.mjs), taken where it would otherwise be drawn; `nested`: a page that is another of
 *   the project's timelines, which the editor holds as a sequence of its own (see planNleTimeline)
 * @typedef {{ key: string, w: number, h: number, sound: boolean, heard?: boolean, volume?: number }} NestedTimeline
 *   Another timeline of the same export played as a clip: its plan's `key`, its stage, whether it has sound of its own
 *   (a clip of it then plays that sound too), and whether the clip is heard and how loud
 * @typedef {{ names: Set<string>, sources: Map<string, NleFile>, measured: Set<string>, seq: { file: number, clip: number } }} NleShared
 *   What the plans of one export's timelines share (nleShared): the media folder's names, its sources (one file however
 *   many timelines use it) and the ids of files and clips, unique in the export
 * @typedef {{ place: import('./draft-texts.mjs').TextPlace, keys: import('./draft-texts.mjs').TextKeys[], layer?: DraftLayer, rectangle?: DraftClipLook['rectangle'] }} DraftMotion
 *   A clip's settings in a draft's editor, and keyframes for what changes, frames from its first; `layer`: the clip is
 *   a picture drawn for it (draft-pictures.mjs), not its file
 * @typedef {{ rect: { x: number, y: number, w: number, h: number }, w: number, h: number, motion: import('./draft-pictures.mjs').PictureMotion, look?: string }} DraftLayer
 *   The part `rect` of a footage clip's file (in the browser's px of it) as the browser draws it (its vision effects,
 *   its grade), still, `w` × `h`, drawn as the film plays it; `motion` how the file lands on the film's picture; `look`
 *   what draws it besides its file and that part (draft-pictures.mjs): clips of one file alike in it can share a layer
 *   (sharedLayers)
 * @typedef {{ from: number, to: number, w: number, h: number, file?: NleFile, audio?: { path: string, from: number, to: number, speed: number }, channels?: number }} SharedLayer
 *   A layer several footage clips play (sharedLayers): its file's frames [from, to) on the draft's rate, drawn at its
 *   own speed, `w` × `h`; `file` once planned, with the sound recorded with any of them (`audio`, `channels`)
 * @typedef {'voice' | 'music' | 'sfx' | 'footage'} SoundRole
 *   A sound's stem (see soundStem)
 * @typedef {{ from: number, to: number, speed: number, curve?: [number, number][], reverse?: boolean }} SoundTiming
 * @typedef {SoundTiming & { id: string, src: string, path: string, at: number, volume: number, bakedFrom?: SoundTiming,
 *   enabled: boolean, role: SoundRole, track?: number, sourceRow?: string, picture?: string, facts: SourceFacts | null, fade?: [number, number],
 *   chain?: import('openfilm/kernel/sound-engine').Step[], levels?: [number, number, string?][], extracted?: string, within?: string }} NleSound
 *   A sound: the source seconds [from, to) at `speed`, placed at film second `at`; `picture`: the footage clip it is
 *   the sound of; `bakedFrom`: its original timing when a sound effect or pitch change already made its WAV;
 *   `fade`: its fades in and out, film seconds (fitted to its length); `levels`: its volume over its time,
 *   `[seconds into it on the film, level, curve to the next?]` (film-doc clipLevels); `extracted`: a file made for the
 *   export (another than the first of a file's sounds, taken out of it), by the name its media file gets (`rec - sound
 *   2`), copied into the media folder even when the others are linked; `within`: a sound of another timeline the
 *   picture `within` plays, left out where that picture is a clip of its sequence (whose sound it is then)
 * @typedef {{ stage: { w: number, h: number }, duration: number, pictures: NlePicture[], sounds: NleSound[] }} NleFilm
 * @typedef {{ title: string, fps: number, audio: 'clips' | 'stems', media: 'copy' | 'link', mediaDir: string,
 *   stems?: SoundRole[], audioTracks?: 'roles' | 'source', alpha?: NleAlpha, editable?: boolean, embeddedAudio?: boolean, draftAudioSlices?: boolean, footage?: 'auto' | 'source' | 'render',
 *   fcpxmlRetime?: boolean, originals?: boolean, draftOriginals?: boolean, opacityFades?: boolean, shared?: NleShared, key?: string, nestedSound?: 'sequence' | 'out' }} NlePlanOptions
 *   `originals`: footage drawn with its look also comes as itself, on a track switched off under it (with complete sources kept);
 *   `shared`: what this plan shares with the other timelines of its export; `key`: the timeline's own, which a clip of
 *   it in another one names; `nestedSound`: where the sound of a clip of another timeline's sequence is heard: as an
 *   audio clip of that sequence (`sequence`, the default), or as its own sounds pulled out onto this timeline (`out`,
 *   as when it is drawn: DaVinci Resolve takes an XML's nested sequence apart and drops its audio clips)
 * @typedef {'png' | 'prores4444'} NleAlpha How a picture with alpha is written, in a MOV (default ProRes 4444)
 * @typedef {{ timebase: number, ntsc: boolean, fps: number }} NleRate
 * @typedef {{ value: string, rate: NleRate }} NleTimecode
 * @typedef {{ kind: 'render', clip: string, frames: number, fullSource?: boolean, audio?: { path: string, from: number, to: number, speed: number, curve?: [number, number][], reverse?: boolean },
 *     layer?: { rect: { x: number, y: number, w: number, h: number }, w: number, h: number, nw: number, nh: number }, time?: [number, number] }
 *   | { kind: 'copy', from: string }
 *   | { kind: 'link', from: string }
 *   | { kind: 'raster', from: string, src: string, w: number, h: number }
 *   | { kind: 'transcode', from: string, to: 'prores422hq' | NleAlpha | 'wav', segment?: { from: number, to: number, speed: number, seconds: number, curve?: [number, number][], reverse?: boolean } }
 *   | { kind: 'transcode', from: string, to: 'h264', color: VideoColor, segment?: never }
 *   | { kind: 'remux', from: string, hevc?: boolean }
 *   | { kind: 'draft-timed-footage', from: string, start: number, end: number, speed: number, fps: number, frames: number, ticks: number, channels: number, audioPath?: string }
 *   | { kind: 'draft-audio-slice', from: string, fromSample: number, count: number, lead: number, samples: number }
 *   | { kind: 'stem', role: SoundRole }} NleMediaJob
 *   How a file is made: a clip rendered (`time`: a layer several clips play, its file's seconds [from, to) at their own
 *   speed), a source cloned or pointed at, a still drawn to PNG, a source converted (`segment`: only those source
 *   seconds, at that speed, `seconds` long), a source's streams put into an MP4 as they are (`remux`), a mixed stem
 * @typedef {{ id: string, name: string, path: string, job: NleMediaJob, durationFrames: number,
 *   video?: { w: number, h: number, alpha: boolean, still: boolean, fps?: number }, audio?: { channels: number, sampleRate: number }, timecode?: NleTimecode,
 *   nativeRate?: NleRate, nativeFrames?: number, sourceDuration?: number }} NleFile
 *   A linked file's measured `sourceDuration` in seconds is independent of the sequence's rounded duration.
 * @typedef {{ id: string, name: string, fileId: string, start: number, end: number, in: number, out: number, enabled: boolean,
 *   motion?: { scale: number, center: { h: number, v: number } }, draftLook?: DraftClipLook, draftMotion?: DraftMotion, gain?: number, speed?: number,
 *   levels?: { when: number, value: number }[], fadeFrames?: [number, number], volumeKeys?: { when: number, value: number }[],
 *   opacity?: { when: number, value: number }[], bakedFrom?: SoundTiming,
 *   linkGroup?: string, sourceRow?: string, rasterCrop?: {x:number,y:number,w:number,h:number}, sequence?: string,
 *   draftSourceRange?: { start: number, duration: number }, fcpxmlSourceFrames?: number, nativeRange?: { start: number, end: number } }} NleClip
 *   Sequence frames [start, end), file frames [in, out); `gain` linear; `levels` its gain's keyframes (its fades and its
 *   volume over its time), frames from the clip's first; `fadeFrames` its fades in and out, frames; `volumeKeys` its
 *   volume over its time alone (its gain times its level, no fades), keyframes as `levels` are; `sequence`: the clip
 *   plays another timeline of the export (its plan's `key`), [in, out) its frames, and has no file (`fileId` '')
 *   `draftSourceRange` preserves the original media trim in microseconds when project frames cannot represent it.
 *   `nativeRange` preserves linked footage cuts on the file's frame clock when project frames lose a source frame.
 * @typedef {{ name: string, enabled: boolean, clips: NleClip[], sourceTrack?: number, role?: SoundRole, backup?: boolean }} NleTrack
 *   a role's track (or a stem's) names its `role`; FCPXML maps it to its own roles and the .otio keeps it in metadata
 * @typedef {{ name: string, rate: NleRate, width: number, height: number, durationFrames: number, video: NleTrack[],
 *   audio: NleTrack[], files: NleFile[], key?: string, sequenceMarkers?: import('./nle-markers.mjs').StackMarker[] }} NleTimeline
 *   `files`: those its clips use (a file several timelines use is one object in each one's list)
 */

/** The frame rates editors take. 23.976, 29.97 and 59.94 are xmeml's `ntsc` kind. */
export const NLE_FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];

/** The editors' rate nearest `fps`. @param {number} fps */
export const nleFps = (fps) => NLE_FPS.reduce((best, f) => (Math.abs(f - fps) < Math.abs(best - fps) ? f : best), 30);

/** 29.97 / 59.94 / 23.976 → ntsc (a whole timebase, the true rate ×1000/1001). @param {number} fps @returns {NleRate} */
export function nleRate(fps) {
  const base = Math.max(1, Math.round(fps));
  const ntsc = exactRate(fps).den === 1001;
  return ntsc ? { timebase: base, ntsc: true, fps: (base * 1000) / 1001 } : { timebase: base, ntsc: false, fps: base };
}

/** A source's SMPTE address, only when its label and rate agree. @param {string | undefined} raw @param {number | undefined} fps @returns {NleTimecode | undefined} */
export function sourceTimecode(raw, fps) {
  const parts = /^(\d{2}):([0-5]\d):([0-5]\d)([:;.])(\d{2,3})$/.exec(raw ?? '');
  if (!parts || !fps || fps <= 0 || fps >= 500) return;
  const rate = nleRate(fps);
  if (Math.abs(rate.fps - fps) > 0.001) return;
  const hours = Number(parts[1]), minutes = Number(parts[2]), seconds = Number(parts[3]), frames = Number(parts[5]);
  if (hours >= 24 || frames >= rate.timebase) return;
  const drop = parts[4] !== ':';
  if (drop && (!rate.ntsc || ![30, 60].includes(rate.timebase)
    || (minutes % 10 !== 0 && seconds === 0 && frames < rate.timebase / 15))) return;
  return { value: parts[0].replace('.', ';'), rate };
}

/** Seconds → sequence frames. @param {number} sec @param {NleRate} rate */
export const toFrame = (sec, rate) => Math.round(sec * rate.fps);

/** Available frames in the file's own clock, including both handles.
 * @param {NleFile} file @param {NleRate} rate */
export const mediaFrames = (file, rate) => file.nativeFrames ?? Math.max(1, toFrame(file.sourceDuration ?? file.durationFrames / rate.fps, file.nativeRate ?? rate));

/** Film seconds [at, end) as frames, each edge rounded alone: clips back to back share their cut. @param {number} at @param {number} end @param {NleRate} rate */
export const frameSpan = (at, end, rate) => ({ start: toFrame(at, rate), end: toFrame(end, rate) });

/**
 * Overlapping items spread over lanes: by start, each into the first lane free again (`[start, end)`: back to back is
 * not overlapping). Returns each item's lane, in the items' order.
 * @param {readonly { start: number, end: number }[]} items
 */
export function allocateLanes(items) {
  const order = items.map((_, i) => i).sort((a, b) => items[a].start - items[b].start || a - b);
  /** @type {number[]} */
  const ends = [];
  const out = new Array(items.length).fill(0);
  for (const i of order) {
    let lane = ends.findIndex((end) => end <= items[i].start);
    if (lane < 0) { lane = ends.length; ends.push(items[i].end); } else ends[lane] = items[i].end;
    out[i] = lane;
  }
  return out;
}

const round6 = (/** @type {number} */ n) => { const r = Math.round(n * 1e6) / 1e6; return Object.is(r, -0) ? 0 : r; };

/** A tenth of a pixel: an edge this near the frame's is on it. */
const EDGE_PX = 0.1;

/**
 * Where `object-position` puts a picture in its box: px from the box's left and top, given the room left over on each
 * axis (negative when the picture spills past). A share of that room, or a length; null for anything else (calc()).
 * @param {string | undefined} position @param {number} roomX @param {number} roomY
 */
function objectOffset(position, roomX, roomY) {
  const [x = '50%', y = '50%', ...more] = String(position ?? '').trim().split(/\s+/).filter(Boolean);
  if (more.length) return null;
  const along = (/** @type {string} */ v, /** @type {number} */ room) => {
    const m = /^(-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)(%|px)?$/i.exec(v);
    if (!m || (!m[2] && Number(m[1]) !== 0)) return null;
    return m[2] === '%' ? (room * Number(m[1])) / 100 : Number(m[1]);
  };
  const dx = along(x, roomX), dy = along(y, roomY);
  return dx == null || dy == null ? null : { x: dx, y: dy };
}

/**
 * A picture's own size for the export: the file's, as ffprobe reads it, and the browser's own size of the clip only
 * when it is a size of its own. The browser falls back to the stage's shape when it could not read the file's (see
 * timeline.mjs), and the stage's shape is not the picture's: taking it over the probed size stretched a landscape
 * clip on a portrait stage, and pushed it off the stage where it sat low (#501).
 * @param {SourceFacts | null} probed @param {{ w: number | null, h: number | null } | null} seen
 * @param {{ w: number, h: number }} stage
 * @param {string} [stillSource] The source of a still delivered as seen by the timeline.
 * @returns {{ w: number, h: number } | null}
 */
export function ownSize(probed, seen, stage, stillSource) {
  // ImageIO also handles mirrored quarter turns. Draft motion and delivery must use the same upright PNG.
  if (stillSource && macHeic(stillSource) && seen?.w && seen.h) return { w: seen.w, h: seen.h };
  const pw = probed?.w ?? 0, ph = probed?.h ?? 0;
  if (pw > 0 && ph > 0) return { w: pw, h: ph };
  const w = seen?.w ?? 0, h = seen?.h ?? 0;
  if (!(w > 0 && h > 0)) return null;
  /* the stage's shape: the browser's fallback, not the picture's */
  if (w === stage.w && h === stage.h) return null;
  return { w, h };
}

/**
 * A footage or still clip's place (fitted whole inside its `box`, or the stage, or filling it: `fit` contain or cover;
 * where in it `position` says, centered when not said; `r` turns it about its center) as Basic Motion: the source's own
 * pixels × scale %, its center moved from the frame's by a share of the frame's width and height. A fill is cut at its
 * box, which Basic Motion can't do: only a box over the whole frame, which cuts nothing the frame does not, comes as a
 * move. A rotation, no size known, another fit or a position it can't read → `bake`.
 * @param {{ w?: number, h?: number }} natural @param {{ w: number, h: number }} stage @param {FilmBox} [box]
 * @param {{ fit?: string, position?: string }} [look]
 * @returns {{ kind: 'none' } | { kind: 'motion', motion: { scale: number, center: { h: number, v: number } } } | { kind: 'bake' }}
 */
export function containMotion(natural, stage, box, look = {}) {
  const nw = natural.w ?? 0, nh = natural.h ?? 0;
  const fit = look.fit ?? 'contain';
  if (!(nw > 0 && nh > 0) || Math.abs(box?.r ?? 0) > 1e-6 || (fit !== 'contain' && fit !== 'cover')) return { kind: 'bake' };
  const rect = pictureRect('video', { w: nw, h: nh }, stage, box);
  const k = (fit === 'cover' ? Math.max : Math.min)(rect.w / nw, rect.h / nh);
  const pw = nw * k, ph = nh * k;
  const offset = objectOffset(look.position, rect.w - pw, rect.h - ph);
  if (!offset) return { kind: 'bake' };
  const spills = pw > rect.w + EDGE_PX || ph > rect.h + EDGE_PX;
  const overFrame = rect.x <= EDGE_PX && rect.y <= EDGE_PX && rect.x + rect.w >= stage.w - EDGE_PX && rect.y + rect.h >= stage.h - EDGE_PX;
  if (spills && !overFrame) return { kind: 'bake' };
  const cx = rect.x + offset.x + pw / 2;
  const cy = rect.y + offset.y + ph / 2;
  const scale = round6(k * 100);
  const center = { h: round6((cx - stage.w / 2) / stage.w), v: round6((cy - stage.h / 2) / stage.h) };
  if (Math.abs(scale - 100) < 1e-4 && center.h === 0 && center.v === 0) return { kind: 'none' };
  return { kind: 'motion', motion: { scale, center } };
}

/** What a picture's own style says as CSS does anyway: the values that change nothing. */
const NEUTRAL = /** @type {Record<string, (value: string) => boolean>} */ ({
  opacity: (v) => v === '100%' || Number(v) === 1,
  filter: (v) => v === 'none',
  'backdrop-filter': (v) => v === 'none',
  'clip-path': (v) => v === 'none',
  'mask-image': (v) => v === 'none',
  'mix-blend-mode': (v) => v === 'normal',
  'box-shadow': (v) => v === 'none',
  'border-radius': (v) => /^0(?:px|%)?$/.test(v),
  border: (v) => v === 'none' || /^0(?:px)?$/.test(v),
  outline: (v) => v === 'none',
});
/** Where a picture sits in its box: Basic Motion says it (containMotion), from the values the browser computes. */
const PLACED = new Set(['object-fit', 'object-position']);

/**
 * The declarations of a picture's `style` that make a look of its own: past where it sits in its box, and past what
 * says only what CSS does anyway.
 * @param {string} style @returns {[string, string][]}
 */
export function ownLook(style) {
  return declarations(style).filter(([key, value]) => {
    if (PLACED.has(key)) return false;
    const v = value.replace(/\s*!important$/i, '').trim().toLowerCase();
    return !NEUTRAL[key]?.(v);
  });
}

/** Static, direct CSS that changes only placement or an opaque video's covered background. The caller must also
 * verify the computed surface and full picture coverage. Unknown selectors, scripts, external CSS and effects bake.
 * @param {string} markup @param {{id:string,class?:string,style?:string}} clip */
export function plainFootageCss(markup, clip) {
  if (/<script\b|<link\b[^>]*\brel\s*=\s*["']?stylesheet|<(?:html|body|section)\b[^>]*\b(?:style|class|id)\s*=/i.test(markup)) return false;
  const classes = new Set((clip.class ?? '').split(/\s+/).filter(Boolean));
  const neutral = (/** @type {string} */ style) => ownLook(declarations(style).filter(([key]) => !['background', 'background-color'].includes(key))
    .map(([key, value]) => `${key}:${value}`).join(';')).length === 0;
  if (!neutral(clip.style ?? '')) return false;
  for (const match of markup.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    if (/@/.test(match[1].replace(/\/\*[\s\S]*?\*\//g, ''))) return false;
    for (const rule of cssRules(match[1])) for (const selector of rule.prelude.split(',').map((s) => s.trim())) {
      if (!/^(?:[a-z][\w-]*)?(?:[.#][\w-]+)*$/i.test(selector) || !selector) return false;
      const tag = /^[a-z][\w-]*/i.exec(selector)?.[0]?.toLowerCase();
      if (tag === 'html' || tag === 'body' || tag === 'section') {
        if (declarations(rule.block).some(([key, value]) => !['background', 'background-color'].includes(key)
          && !(['margin', 'padding'].includes(key) && /^0(?:px)?$/.test(value)))) return false;
        continue;
      }
      if (tag && tag !== 'video') continue;
      const ids = [...selector.matchAll(/#([\w-]+)/g)].map((m) => m[1]);
      const names = [...selector.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
      if (ids.some((id) => id !== clip.id) || names.some((name) => !classes.has(name))) continue;
      if (!neutral(rule.block)) return false;
    }
  }
  return true;
}

/**
 * Which stem a sound of the film goes in: a video's own sound is its footage's (what was recorded with the picture, not
 * a voice-over); any other sound by film-doc's soundRole (its folder, its name, else a voice). An export's stems and an
 * editor's sound tracks are named by it.
 * @param {string} src @returns {SoundRole}
 */
export const soundStem = (src) => (clipKind(src) === 'video' ? 'footage' : soundRole(src));

const extOf = (/** @type {string} */ path) => {
  const base = path.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
};
/** Containers Premiere can't read: converted to ProRes. */
const VIDEO_CONVERT = new Set(['webm', 'mkv', 'ogv', 'flv']);
/** Pictures editors read as they are; any other is drawn to a PNG. */
const STILL_COPY = new Set(['png', 'jpg', 'jpeg', 'tif', 'tiff', 'bmp', 'psd']);
/** Sounds editors read as they are (and the sound inside a video container); any other becomes WAV. */
const AUDIO_COPY = new Set(['wav', 'aif', 'aiff', 'mp3', 'm4a', 'aac', 'mp4', 'mov', 'm4v']);

/* the footage's sound first, under its picture, as an editor lays out the sound of what was shot */
const ROLE_ORDER = /** @type {SoundRole[]} */ (['footage', 'voice', 'sfx', 'music']);
const ROLE_NAME = { footage: 'Footage', voice: 'Voice', sfx: 'SFX', music: 'Music' };
// Keep the 80 UTF-16 unit budget without splitting a supplementary character. A lone surrogate
// would be replaced on disk but preserved in JSON, making the exported project unreadable.
/** @param {string} name */
export function exportStem(name) {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[\uD800-\uDFFF]/gu, '');
}
/**
 * Reserve distinct output names even on a case-insensitive Mac volume. Lowercase alone
 * misses Straße/STRASSE, final sigma and ligatures. Decompose before changing case so
 * that combining marks compare alike. Only the key changes, never a source path.
 * @param {string} name
 */
export function exportNameKey(name) {
  return name.normalize('NFD').toLowerCase().toUpperCase().normalize('NFC');
}

const stemOf = (/** @type {string} */ src) => (src.split(/[\\/]/).pop() ?? src).replace(/\.[^.]+$/, '');

/** Stable source-row identity, independent of file names and export formats.
 * @param {readonly { id: string, track?: number }[]} sounds
 */
function sourceAudioGroups(sounds) {
  const tracks = new Set();
  for (const sound of sounds) {
    if (sound.track === undefined) throw new Error(`audio clip ${sound.id} has no source track`);
    tracks.add(sound.track);
  }
  return [...tracks].sort((a, b) => a - b)
    .map((track, i) => ({ key: `track-${track}`, name: `A${i + 1}`, sourceTrack: track }));
}

/**
 * Footage drawn as layers of their own (DraftLayer) that can be one: clips of one file drawn alike (the same part of
 * it, the same `look`) playing parts of it that meet, as a take used again and again at other speeds. Their layer is
 * the part of the file they play in all, drawn at its own speed, as large as the largest of theirs; each clip plays it
 * from its own point at its own speed, as an editor plays a file (it times their keyframes on the file's clock:
 * jianying.mjs keyTime). Only where that is no more frames than their own layers would be: a clip sped past the others
 * keeps its own. → the layer of each clip that shares one (SharedLayer, one object to all of them).
 * @param {{ p: NlePicture, layer: DraftLayer }[]} items @param {NleRate} rate @returns {Map<string, SharedLayer>}
 */
export function sharedLayers(items, rate) {
  /** @type {Map<string, { p: NlePicture, layer: DraftLayer, from: number, to: number, frames: number }[]>} */
  const alike = new Map();
  for (const { p, layer } of items) {
    if (layer.look === undefined || p.kind !== 'video' || p.reverse || p.paced) continue;
    const span = frameSpan(p.at, p.end, rate);
    const frames = span.end - span.start;
    const from = toFrame(p.from, rate);
    const to = Math.min(p.facts?.duration ? toFrame(p.facts.duration, rate) : Infinity, from + Math.round(frames * p.speed));
    if (frames <= 0 || to <= from) continue;
    const r = layer.rect;
    const key = JSON.stringify([p.path, [r.x, r.y, r.w, r.h].map((v) => Math.round(v * 64) / 64), layer.look]);
    alike.set(key, [...(alike.get(key) ?? []), { p, layer, from, to, frames }]);
  }
  /** @type {Map<string, SharedLayer>} */
  const shared = new Map();
  for (const list of alike.values()) {
    list.sort((a, b) => a.from - b.from);
    for (let i = 0; i < list.length;) {
      /* the clips whose parts meet: each starts before (or where) those before it end */
      let j = i + 1, to = list[i].to;
      while (j < list.length && list[j].from <= to) to = Math.max(to, list[j++].to);
      const run = list.slice(i, j);
      i = j;
      if (run.length < 2 || to - run[0].from > run.reduce((n, x) => n + x.frames, 0)) continue;
      const largest = run.reduce((a, b) => (b.layer.w * b.layer.h > a.layer.w * a.layer.h ? b : a)).layer;
      /** @type {SharedLayer} */
      const layer = { from: run[0].from, to, w: largest.w, h: largest.h };
      for (const x of run) shared.set(x.p.id, layer);
    }
  }
  return shared;
}

/** What the plans of one export's timelines share (NleShared): nothing yet. @returns {NleShared} */
export const nleShared = () => ({ names: new Set(), sources: new Map(), measured: new Set(), seq: { file: 0, clip: 0 } });

/**
 * Where a page of its own size `own` (another timeline's stage) lands in the film, as Basic Motion: fitted whole in its
 * box (film-doc pictureRect, as the film draws a page), its scale over its own pixels and its middle; `bake` when it
 * is turned.
 * @param {{ w: number, h: number }} own @param {{ w: number, h: number }} stage @param {FilmBox | undefined} box
 * @returns {{ kind: 'bake' } | { kind: 'none' } | { kind: 'motion', motion: { scale: number, center: { h: number, v: number } } }}
 */
export function pageMotion(own, stage, box) {
  if (!(own.w > 0 && own.h > 0) || Math.abs(box?.r ?? 0) > 1e-6) return { kind: 'bake' };
  const rect = pictureRect('page', own, stage, box);
  const scale = round6((rect.w / own.w) * 100);
  const center = { h: round6((rect.x + rect.w / 2 - stage.w / 2) / stage.w), v: round6((rect.y + rect.h / 2 - stage.h / 2) / stage.h) };
  if (Math.abs(scale - 100) < 1e-4 && center.h === 0 && center.v === 0) return { kind: 'none' };
  return { kind: 'motion', motion: { scale, center } };
}

/**
 * The timeline, planned: tracks, each clip's frames, the file each points at and how that file is made.
 * Audio clips group by role by default; `audioTracks: 'source'` retains source rows and requires their indices.
 * Planned with the other timelines of its export (`shared`), a source they use too is the one file they have, and a
 * picture that is one of them (`nested`, placed as Basic Motion can say) is a clip of its sequence, with its sound.
 * @param {NleFilm} film @param {NlePlanOptions} opts @returns {NleTimeline}
 */
export function planNleTimeline(film, opts) {
  const rate = nleRate(opts.fps);
  const originalFootage = opts.footage === 'source';
  const keepSources = originalFootage || opts.footage === 'auto';
  const editable = keepSources || opts.editable;
  /* a picture's fades as the editor's own Opacity keyframes on its file (Premiere Pro, DaVinci Resolve), not drawn (#601) */
  const opacityFades = Boolean(opts.opacityFades) && editable;
  const sourceTracks = opts.audioTracks === 'source';
  const embeddedAudio = opts.embeddedAudio && opts.audio === 'clips';
  const soundOut = opts.nestedSound === 'out';
  const { stage } = film;
  const shared = opts.shared ?? nleShared();
  /** @type {NleFile[]} */
  const files = [];
  /** @type {Map<string, NleFile>} */
  const bySource = new Map();
  /** @type {Map<string, NleFile>} Identical baked trims on this timeline share a physical media file. */
  const byTimedTrim = new Map();
  const names = shared.names;
  const total = Math.max(1, toFrame(film.duration, rate));

  const mediaPath = (/** @type {string} */ stem, /** @type {string} */ ext) => {
    const base = exportStem(stem) || 'clip';
    let name = `${base}.${ext}`;
    for (let n = 2; names.has(exportNameKey(name)); n++) name = `${base} (${n}).${ext}`;
    names.add(exportNameKey(name));
    /* the system's own separators: a draft on Windows names its files with backslashes, as 剪映 does */
    return { name, path: join(opts.mediaDir, name) };
  };
  const addFile = (/** @type {Omit<NleFile, 'id'>} */ f) => { const file = { id: `file-${++shared.seq.file}`, ...f }; files.push(file); return file; };
  const clipId = () => `clipitem-${++shared.seq.clip}`;

  /** Files whose length was measured; the others grow to what is used of them (a still has no length). */
  const measured = shared.measured;
  /** Keep both edges on the sequence clock. Dividing rounded source frames back by speed can erase a slow
   * last frame or move the cut by several frames. Only shorten it for genuinely shorter media (e.g. an
   * extracted sound). A partial final source frame is usable, a trim starting at EOF is not.
   * @param {NleFile} file @param {NlePicture | NleSound} source @param {{ start: number, end: number }} span
   * @param {number} speed @param {number} first */
  const sourceCut = (file, source, span, speed, first) => {
    const duration = measured.has(file.id) ? source.facts?.duration : undefined;
    if (duration && source.from >= duration) return null;
    const count = Math.max(1, Math.round((span.end - span.start) * speed));
    const available = duration ? Math.ceil(duration * rate.fps - 1e-9) : Infinity;
    file.durationFrames = Math.max(file.durationFrames, Math.min(available, first + count));
    const start = Math.min(first, file.durationFrames - 1);
    const out = Math.min(file.durationFrames, start + count);
    const to = 'kind' in source ? source.from + (source.end - source.at) * speed : source.to;
    const end = duration && to > duration + MEDIA_END_TOLERANCE
      ? Math.min(span.end, span.start + Math.round((out - start) / speed)) : span.end;
    return end > span.start ? { start: span.start, end, in: start, out } : null;
  };

  // Only plain, paired source audio can end early inside the last video frame.
  /** @type {Map<string, NleSound | null>} */
  const pairedEnds = new Map();
  if (opts.fcpxmlRetime && sourceTracks && opts.audio === 'clips') {
    for (const s of film.sounds) {
      if (!s.picture) continue;
      if (pairedEnds.has(s.picture)) { pairedEnds.set(s.picture, null); continue; }
      const plain = !s.reverse && !s.curve && !s.extracted && !s.fade && !s.levels?.length && s.to === s.facts?.duration
        && s.speed > 0 && s.speed < 1;
      pairedEnds.set(s.picture, plain ? s : null);
    }
  }
  // A slowed source can use less than one sequence frame. Keep its fractional
  // in-point and the authored sequence span. The shared file may have grown to
  // satisfy another clip's rounding, so take the bound directly from the source.
  /** @param {NleFile} file @param {NlePicture | NleSound} source @param {number} len @param {number} speed */
  const slowSource = (file, source, len, speed, paired = false) => {
    if (!opts.fcpxmlRetime || !(speed > 0 && speed < 1) || source.reverse
      || (file.job.kind !== 'copy' && file.job.kind !== 'link') || ('extracted' in source && source.extracted)) return;
    const seconds = source.facts?.duration;
    if (!seconds || !Number.isFinite(seconds) || seconds <= 0 || !(source.from >= 0)) return;
    const limit = seconds * rate.fps;
    const start = source.from * rate.fps;
    const end = start + len * speed;
    // Only the last display interval may straddle EOF. Plain paired sound is capped at the source end.
    if (start + (len - 1) * speed >= limit || (file.audio && !paired && end > limit + 1e-7)) return;
    return { start, end: Math.min(end, limit), limit };
  };

  /** A source (footage, still, sound) as one file of the folder, however many clips use it. */
  const sourceFile = (/** @type {{ src: string, path: string, facts: SourceFacts | null, extracted?: string, bakedFrom?: unknown }} */ s, /** @type {'video' | 'still' | 'audio'} */ want, /** @type {number} */ minFrames) => {
    // Nested timelines can use the same relative spelling for different recordings.
    const localKey = s.extracted ? 'extracted\0' + s.path : s.path;
    const hit = bySource.get(localKey);
    if (hit) return hit;
    /* one another timeline of the export has already: that file (a file made for the export is its own) */
    const key = s.extracted ? null : s.path;
    const theirs = key ? shared.sources.get(key) : undefined;
    if (theirs) {
      if (!files.includes(theirs)) files.push(theirs);
      bySource.set(localKey, theirs);
      return theirs;
    }
    const facts = s.facts ?? {};
    const ext = extOf(s.path);
    const stem = s.extracted ?? stemOf(s.src);
    /* a file made for the export has nowhere of its own to be linked at */
    const original = () => (opts.media === 'link' && !s.extracted
      ? { name: s.path.split(/[\\/]/).pop() ?? stem, path: s.path, job: /** @type {NleMediaJob} */ ({ kind: 'link', from: s.path }) }
      : { ...mediaPath(stem, ext || 'mov'), job: /** @type {NleMediaJob} */ ({ kind: 'copy', from: s.path }) });
    /** @type {NleFile} */
    let file;
    if (want === 'still') {
      const w = facts.w ?? stage.w, h = facts.h ?? stage.h;
      const made = STILL_COPY.has(ext) ? original() : { ...mediaPath(stem, 'png'), job: /** @type {NleMediaJob} */ ({ kind: 'raster', from: s.path, src: s.src, w, h }) };
      /* a converted still is PNG; a PNG, TIFF or PSD as it is may have alpha too; JPEG and BMP don't */
      file = addFile({ ...made, durationFrames: Math.max(1, minFrames), video: { w, h, alpha: !['jpg', 'jpeg', 'bmp'].includes(ext), still: true } });
    } else {
      const video = want === 'video' ? facts.hasVideo !== false : facts.hasVideo === true;
      const audio = facts.hasAudio ? { channels: facts.channels ?? 2, sampleRate: facts.sampleRate ?? 48_000 } : undefined;
      // Keep the whole recording for later trims. Rewrap compatible streams first (#730).
      // A draft can share one H.264 copy of ordinary VP9 across all its cuts and timelines.
      const convert = video && VIDEO_CONVERT.has(ext) && !originalFootage;
      const draft = convert && opts.editable && !facts.alpha;
      /** @type {Pick<NleFile, 'name' | 'path' | 'job'>} */
      let made;
      if (draft && facts.mp4Copy) {
        made = { ...mediaPath(stem, 'mp4'), job: { kind: 'remux', from: s.path, ...(facts.mp4Copy === 'hevc' ? { hevc: true } : {}) } };
      } else if (draft && facts.draftH264 && opts.alpha !== 'prores4444') {
        made = { ...mediaPath(stem, 'mp4'), job: { kind: 'transcode', from: s.path, to: 'h264', color: facts.draftH264 } };
      } else if (convert) {
        made = { ...mediaPath(stem, 'mov'), job: { kind: 'transcode', from: s.path, to: facts.alpha ? opts.alpha ?? 'prores4444' : 'prores422hq' } };
      } else if (!video && !AUDIO_COPY.has(ext)) {
        made = { ...mediaPath(stem, 'wav'), job: { kind: 'transcode', from: s.path, to: 'wav' } };
      } else made = original();
      const converted = made.job.kind === 'transcode';
      const fullDraftClock = Boolean(opts.editable) && !s.bakedFrom && (
        ['link', 'copy', 'remux'].includes(made.job.kind)
        || (made.job.kind === 'transcode' && !made.job.segment && (made.job.to === 'h264' || made.job.to === 'wav'))
      );
      const nativeRate = keepSources && video && facts.fps ? nleRate(facts.fps) : undefined;
      file = addFile({
        ...made,
        durationFrames: facts.duration ? Math.max(1, toFrame(facts.duration, rate)) : Math.max(1, minFrames),
        ...((made.job.kind === 'link' || fullDraftClock) && facts.duration && Number.isFinite(facts.duration) && facts.duration > 0 ? { sourceDuration: facts.duration } : {}),
        ...(video ? { video: { w: facts.w ?? stage.w, h: facts.h ?? stage.h, alpha: Boolean(facts.alpha), still: false, fps: facts.fps } } : {}),
        ...(audio ? { audio: converted ? { channels: audio.channels, sampleRate: 48_000 } : audio } : {}),
        ...(nativeRate ? { nativeRate } : {}),
        // Three original frames at 60 fps round to two at 30 fps. Converting back would invent a fourth.
        ...(nativeRate && !converted && facts.duration ? { nativeFrames: Math.max(1, toFrame(facts.duration, nativeRate)) } : {}),
        ...(!converted && facts.timecode ? { timecode: facts.timecode } : {}),
      });
      if (facts.duration) measured.add(file.id);
    }
    bySource.set(localKey, file);
    if (key) shared.sources.set(key, file);
    return file;
  };

  /** A draft's original media is trimmed in microseconds. Preserve its source clock at the rounded timeline edge.
   * A rounded edge before the cut holds the authored in point. At EOF, keep the target cut and fit the source
   * range to the material that is actually available. Full H.264 copies use the same in points as the source.
   * @param {NleClip} clip @param {NleFile} file @param {NlePicture | NleSound} source */
  const sourceTrim = (clip, file, source) => {
    const speed = clip.speed ?? 1;
    // Preserve the authored timeline edge for slow motion. Rounding the source length and
    // dividing by speed can otherwise add a frame, moving a butt cut onto a second track.
    if (file.sourceDuration && !source.reverse && source.from < file.sourceDuration) {
      const end = 'end' in source ? source.end : source.at + (source.to - source.from) / source.speed;
      if (source.from + (end - source.at) * speed <= file.sourceDuration + 1e-6) clip.end = toFrame(end, rate);
      const native = file.nativeRate;
      if (native && file.job.kind === 'link') {
        const available = mediaFrames(file, rate);
        const first = Math.max(0, Math.min(available - 1, toFrame(source.from, native)));
        const length = Math.max(1, toFrame((clip.end - clip.start) / rate.fps * speed, native));
        const last = Math.min(available, first + length);
        if (Math.abs(first - clip.in * native.fps / rate.fps) > 1e-6 || last !== toFrame(clip.out / rate.fps, native)) {
          clip.nativeRange = { start: first, end: last };
        }
      }
    }
    const sourceClock = ['link', 'copy', 'remux'].includes(file.job.kind)
      || (file.job.kind === 'transcode' && (file.job.to === 'h264' || (file.job.to === 'wav' && !file.job.segment)))
      || (file.job.kind === 'render' && Boolean(file.job.fullSource));
    const trimmedExtract = 'extracted' in source && Boolean(source.extracted) && 'bakedFrom' in source && Boolean(source.bakedFrom);
    if (!opts.editable || !sourceClock || source.reverse || trimmedExtract || !source.facts?.duration) return;
    const us = (/** @type {number} */ frame) => Math.round(frame * 1e6 / rate.fps);
    const limit = file.sourceDuration ? Math.round(file.sourceDuration * 1e6) : Math.min(Math.round(source.facts.duration * 1e6), us(file.durationFrames));
    if (limit < 1) return;
    const offset = Math.max(0, clip.start / rate.fps - source.at);
    const start = Math.max(0, Math.min(limit - 1, Math.round((source.from + offset * speed) * 1e6)));
    const duration = Math.min(limit - start, Math.max(1, Math.round((us(clip.end) - us(clip.start)) * speed)));
    if (start !== us(clip.in) || duration !== us(clip.out) - us(clip.in)) clip.draftSourceRange = { start, duration };
  };

  /* ── pictures ── */
  /** @type {{ track: number, start: number, end: number, clip: NleClip, original?: boolean }[]} */
  const visual = [];
  /** Footage with its original sound, including rendered footage when the draft keeps sound in its video. */
  /** @type {Map<string, { clip: NleClip, file: NleFile, picture: NlePicture }>} */
  const footage = new Map();
  /* the sound recorded with footage, on its clock: in a picture drawn of it, so the draft keeps the two together */
  const recordedOf = (/** @type {NlePicture} */ p) => (embeddedAudio && p.kind === 'video' ? film.sounds.find((s) => s.picture === p.id && s.path === p.path
    && Math.abs(s.at - p.at) < 0.002 && Math.abs(s.from - p.from) < 0.002 && Math.abs(s.speed - p.speed) < 1e-6
    && Math.abs((s.to - s.from) / s.speed - (p.end - p.at)) < 0.002) : undefined);
  /* a clip with a look of its own (the film's CSS: a crop, round corners) is drawn as the film draws it; one a draft's
     editor moves as the film does (its motion read from the browser) is the editor's own clip there */
  const placementOf = (/** @type {NlePicture} */ p) => {
    const drawn = p.kind === 'page' || p.reverse || p.curve || (p.styled && !p.draftLook) || (p.faded && !(opacityFades && p.fade)) || !p.facts || (!editable && p.kind === 'video' && Math.abs(p.speed - 1) > 1e-6);
    const placement = drawn ? /** @type {const} */ ({ kind: 'bake' }) : containMotion(/** @type {SourceFacts} */ (p.facts), stage, p.draftLook && p.box ? { ...p.box, r: 0 } : p.box, { fit: p.fit, position: p.position });
    const moved = placement.kind === 'bake' && p.draftMotion && p.facts && p.kind !== 'page' && !p.reverse && !p.curve && editable ? p.draftMotion : null;
    return { placement, moved };
  };
  /* footage drawn as layers of their own that can share one; the sound recorded with any of them in it */
  const layers = sharedLayers(film.pictures.flatMap((p) => {
    const layer = placementOf(p).moved?.layer;
    return layer ? [{ p, layer }] : [];
  }), rate);
  for (const layer of new Set(layers.values())) {
    const sound = film.pictures.filter((p) => layers.get(p.id) === layer).map(recordedOf).find(Boolean);
    if (sound) Object.assign(layer, { audio: { path: sound.path, from: layer.from / rate.fps, to: layer.to / rate.fps, speed: 1 }, channels: sound.facts?.channels ?? 2 });
  }
  /** Clips of another timeline of the export (`nested`) with their sound: an audio clip of its sequence each. */
  /** @type {{ clip: NleClip, picture: NlePicture, nested: NestedTimeline }[]} */
  const nestedClips = [];
  /** the pictures that are clips of their timeline's sequence: what they play is heard there */
  const sequenced = new Set();
  for (const p of film.pictures) {
    const span = frameSpan(p.at, p.end, rate);
    const len = span.end - span.start;
    if (len <= 0) continue;
    /* another of the export's timelines: a clip of its sequence, where Basic Motion places it as the film does (else
       drawn, as any page) */
    const nest = p.nested && !p.reverse && !p.styled && !p.faded && (editable || Math.abs(p.speed - 1) < 1e-6) ? pageMotion(p.nested, stage, p.box) : null;
    if (p.nested && nest && nest.kind !== 'bake') {
      const inFrame = toFrame(p.from, rate);
      /** @type {NleClip} */
      const clip = { id: clipId(), name: p.id, fileId: '', sequence: p.nested.key, start: span.start, end: span.end, in: inFrame,
        out: inFrame + Math.max(1, Math.round(len * p.speed)), enabled: !p.hidden, ...(Math.abs(p.speed - 1) > 1e-6 ? { speed: p.speed } : {}),
        ...(nest.kind === 'motion' ? { motion: nest.motion } : {}) };
      visual.push({ track: p.track, start: clip.start, end: clip.end, clip });
      sequenced.add(p.id);
      if (p.nested.sound && opts.audio !== 'stems' && !soundOut) nestedClips.push({ clip, picture: p, nested: p.nested });
      continue;
    }
    const link = sourceTracks && p.kind === 'video' ? { linkGroup: `footage-${p.id}` } : {};
    const recorded = recordedOf(p);
    const bake = () => {
      const native = p.facts?.duration ?? 0;
      const full = !p.reverse && !p.curve && !p.paced && editable && !keepSources && p.kind === 'video' && native > 0;
      const frames = full ? Math.max(1, toFrame(native, rate)) : len;
      if (p.kind === 'video' && (keepSources || full)) {
        /* Keep the complete original even when the timeline uses a rendered picture. */
        sourceFile(p, 'video', toFrame(p.from, rate) + Math.round(len * p.speed));
      }
      const sound = recorded;
      const audio = sound ? {
        path: sound.path, from: full ? 0 : sound.reverse && !sound.curve ? Math.max(sound.from, sound.to - (frames / rate.fps) * sound.speed) : sound.from,
        to: full ? frames / rate.fps : sound.to, speed: full ? 1 : sound.speed, ...(sound.curve ? { curve: sound.curve } : {}), ...(sound.reverse ? { reverse: true } : {}),
      } : undefined;
      const file = addFile({ ...mediaPath(p.id, 'mov'), job: { kind: 'render', clip: p.id, frames, ...(full ? { fullSource: true } : {}), ...(audio ? { audio } : {}) },
        durationFrames: frames, video: { w: stage.w, h: stage.h, alpha: true, still: false },
        ...(sound ? { audio: { channels: sound.facts?.channels ?? 2, sampleRate: 48_000 } } : {}) });
      const inside = full ? Math.min(frames - 1, toFrame(p.from, rate)) : 0;
      /** @type {NleClip} */
      const clip = { id: clipId(), name: p.id, fileId: file.id, ...span, in: inside,
        out: full ? Math.min(frames, inside + Math.max(1, Math.round(len * p.speed))) : len, enabled: !p.hidden,
        ...(full && p.speed !== 1 ? { speed: p.speed } : {}), ...link };
      if (full) sourceTrim(clip, file, p);
      if (sound) footage.set(p.id, { clip, file, picture: p });
      visual.push({ track: p.track, start: clip.start, end: clip.end, clip });
      /* the footage itself under its drawing, editable, its sound linked to it */
      if (opts.originals && keepSources && !sound && p.kind === 'video' && !p.reverse && !p.curve && p.facts && p.facts.hasVideo !== false) {
        const original = sourceFile(p, 'video', toFrame(p.from, rate) + Math.round(len * p.speed));
        const inFrame = toFrame(p.from, rate);
        const cut = sourceCut(original, p, span, p.speed, inFrame);
        if (cut) {
          const placement = containMotion(p.facts, stage, p.box, { fit: p.fit, position: p.position });
          /** @type {NleClip} */
          const plate = { id: clipId(), name: p.id, fileId: original.id, ...cut,
            enabled: !p.hidden, ...(p.speed !== 1 ? { speed: p.speed } : {}), ...link, ...(placement.kind === 'motion' ? { motion: placement.motion } : {}) };
          sourceTrim(plate, original, p);
          footage.set(p.id, { clip: plate, file: original, picture: p });
          visual.push({ track: p.track, start: plate.start, end: plate.end, clip: plate, original: true });
        }
      }
    };
    const { placement, moved } = placementOf(p);
    // At a fractional-rate EOF, the receiver independently rounds the source trim and its playback rate.
    // A rendered copy can carry the exact selected frames at unit speed, with its original available for re-editing.
    const timing = opts.editable && opts.footage === 'render' && opts.media === 'copy' && embeddedAudio && placement.kind === 'none'
      ? draftTimedRange(p, rate.fps) : null;
    const facts = p.facts;
    if (timing && facts?.duration && (!facts.hasAudio || (recorded && (p.speed === 1 || p.timedAudio)))) {
      sourceFile(p, 'video', toFrame(facts.duration, rate));
      const channels = recorded ? facts.channels ?? 2 : 0;
      const key = JSON.stringify([p.path, timing.start, timing.end, timing.speed, timing.frames, channels]);
      const file = byTimedTrim.get(key) ?? addFile({ ...mediaPath(p.id, 'mov'), durationFrames: len,
        job: { kind: 'draft-timed-footage', from: p.path, ...timing, channels, ...(p.timedAudio ? { audioPath: p.timedAudio } : {}) },
        video: { w: facts.w ?? stage.w, h: facts.h ?? stage.h, alpha: false, still: false },
        ...(channels ? { audio: { channels, sampleRate: 48_000 } } : {}) });
      byTimedTrim.set(key, file);
      const clip = { id: clipId(), name: p.id, fileId: file.id, ...span, in: 0, out: len, enabled: !p.hidden, ...link };
      if (recorded) footage.set(p.id, { clip, file, picture: p });
      visual.push({ track: p.track, ...span, clip });
      continue;
    }
    if (placement.kind === 'bake' && !moved) { bake(); continue; }
    if (moved?.layer) {
      /* a layer of its own: the part of its file it shows, as the browser draws it, still, drawn as the film plays it
         and moved by the editor's keyframes; as a drawn clip's, its file kept beside it and its sound in it */
      const { rect, w, h, motion } = moved.layer;
      if (keepSources) sourceFile(p, 'video', toFrame(p.from, rate) + Math.round(len * p.speed));
      const shared = layers.get(p.id);
      if (shared) {
        /* one the clips of its file drawn alike share: drawn at the file's own speed over the part they play, where
           the first of them is; this clip plays it from its own point at its own speed */
        shared.file ??= addFile({ ...mediaPath(p.id, 'mov'),
          job: { kind: 'render', clip: p.id, frames: shared.to - shared.from, layer: { rect, w: shared.w, h: shared.h, nw: motion.nw, nh: motion.nh },
            time: [shared.from / rate.fps, shared.to / rate.fps], ...(shared.audio ? { audio: shared.audio } : {}) },
          durationFrames: shared.to - shared.from, video: { w: shared.w, h: shared.h, alpha: true, still: false },
          ...(shared.audio ? { audio: { channels: shared.channels ?? 2, sampleRate: 48_000 } } : {}) });
        /* as far as it plays, the layer's end at most (it holds what all of them play, the file's end at most) */
        const inFrame = toFrame(p.from, rate) - shared.from;
        const out = Math.min(shared.to - shared.from, inFrame + Math.round(len * p.speed));
        if (out <= inFrame) continue;
        /** @type {NleClip} */
        const clip = { id: clipId(), name: p.id, fileId: shared.file.id, ...span, in: inFrame, out,
          enabled: !p.hidden, ...(p.speed !== 1 ? { speed: p.speed } : {}), draftMotion: { ...moved, layer: { ...moved.layer, w: shared.w, h: shared.h } }, ...link };
        if (recorded) footage.set(p.id, { clip, file: shared.file, picture: p });
        visual.push({ track: p.track, start: clip.start, end: clip.end, clip });
        continue;
      }
      const audio = recorded ? { path: recorded.path, from: recorded.from, to: recorded.to, speed: recorded.speed } : undefined;
      const file = addFile({ ...mediaPath(p.id, 'mov'), job: { kind: 'render', clip: p.id, frames: len, layer: { rect, w, h, nw: motion.nw, nh: motion.nh }, ...(audio ? { audio } : {}) },
        durationFrames: len, video: { w, h, alpha: true, still: false }, ...(recorded ? { audio: { channels: recorded.facts?.channels ?? 2, sampleRate: 48_000 } } : {}) });
      /** @type {NleClip} */
      const clip = { id: clipId(), name: p.id, fileId: file.id, ...span, in: 0, out: len, enabled: !p.hidden, draftMotion: moved, ...link };
      if (recorded) footage.set(p.id, { clip, file, picture: p });
      visual.push({ track: p.track, start: clip.start, end: clip.end, clip });
      continue;
    }
    let inFrame = p.kind === 'still' ? 0 : toFrame(p.from, rate);
    const speed = editable && p.kind === 'video' ? p.speed : 1;
    const sourceLength = Math.round(len * speed);
    const file = sourceFile(p, p.kind === 'still' ? 'still' : 'video', inFrame + sourceLength);
    const sound = pairedEnds.get(p.id);
    const paired = sound && p.kind === 'video' && sound.path === p.path && sound.speed === speed
      && sound.from === p.from && sound.at === p.at && sound.to === p.facts?.duration
      && frameSpan(sound.at, sound.at + (sound.to - sound.from) / speed, rate).end === span.end;
    const trim = slowSource(file, p, len, speed, Boolean(paired));
    const cut = trim ? { ...span, in: trim.start, out: trim.end } : sourceCut(file, p, span, speed, inFrame);
    if (!cut) continue;
    /** @type {NleClip} */
    const clip = {
      id: clipId(), name: p.id, fileId: file.id, ...cut, enabled: !p.hidden,
      ...(speed !== 1 ? { speed } : {}),
      ...link,
      ...(placement.kind === 'motion' ? { motion: placement.motion } : {}),
      ...(p.draftLook && !moved ? { draftLook: p.draftLook } : {}),
      ...(moved ? { draftMotion: moved } : {}),
    };
    if (trim) clip.fcpxmlSourceFrames = trim.limit;
    if (opacityFades && p.fade && (p.fade[0] > 0 || p.fade[1] > 0)) clip.opacity = fadeKeyframes(p.fade, clip.end - clip.start, 100, rate);
    if (p.kind === 'video') {
      if (!trim) sourceTrim(clip, file, p);
      footage.set(p.id, { clip, file, picture: p });
    }
    visual.push({ track: p.track, start: clip.start, end: clip.end, clip });
  }
  // A rendered effect only has the frames of the cut. Keep an aligned,
  // disabled source on the timeline so an editor can trim past either edge.
  // Only the visible rendering owns the sound, even when both share a source.
  if (opts.draftOriginals && keepSources && opts.media === 'link') {
    const rendered = new Set(files.filter(f => f.job.kind === 'render').map(f => f.id));
    const sources = new Map(film.pictures.map(p => [p.id, p]));
    for (const { track, start, end, clip } of visual.slice()) {
      if (!rendered.has(clip.fileId)) continue;
      const p = sources.get(clip.name);
      if (!p || p.kind !== 'video' || p.reverse || !p.facts?.duration || p.facts.hasVideo === false
        || !(p.from < p.facts.duration && p.speed > 0)) continue;
      const first = toFrame(p.from, rate);
      const last = first + Math.max(1, Math.round((end - start) * p.speed));
      const file = sourceFile(p, 'video', last);
      if (file.job.kind !== 'link') continue;
      const placement = containMotion(p.facts, stage, p.box, { fit: p.fit, position: p.position });
      /** @type {NleClip} */
      const original = { id: clipId(), name: p.id, fileId: file.id, start, end, in: first, out: last,
        enabled: false, ...(p.speed !== 1 ? { speed: p.speed } : {}),
        ...(placement.kind === 'motion' ? { motion: placement.motion } : {}) };
      sourceTrim(original, file, p);
      original.end = end;
      visual.push({ track, start, end, clip: original, original: true });
    }
  }
  /** @type {NleTrack[]} */
  const video = [];
  for (const index of [...new Set(visual.map((v) => v.track))].sort((a, b) => b - a)) {
    /* the originals of what was drawn on a track first, under it, switched off */
    for (const original of [true, false]) {
      const items = visual.filter((v) => v.track === index && Boolean(v.original) === original).sort((a, b) => a.start - b.start);
      if (!items.length) continue;
      const lanes = allocateLanes(items);
      const count = Math.max(0, ...lanes) + 1;
      for (let lane = 0; lane < count; lane++) {
        const clips = items.filter((_, i) => lanes[i] === lane).map((v) => v.clip);
        video.push({ name: `Track ${index + 1}${original ? ' original' : ''}${count > 1 ? ` (${lane + 1})` : ''}`, enabled: !original && clips.some((c) => c.enabled), clips, sourceTrack: index,
          ...(original && opts.draftOriginals ? { backup: true } : {}) });
      }
    }
  }

  /* ── sound ── */
  /** @type {NleTrack[]} */
  const audio = [];
  if (opts.audio === 'stems') {
    for (const role of ROLE_ORDER) {
      if (!opts.stems?.includes(role)) continue;
      const file = addFile({ ...mediaPath(`${opts.title || 'Film'} - ${role}`, 'wav'), job: { kind: 'stem', role }, durationFrames: total, audio: { channels: 2, sampleRate: 48_000 } });
      audio.push({ name: ROLE_NAME[role], enabled: true, role, clips: [{ id: clipId(), name: `${ROLE_NAME[role]} stem`, fileId: file.id, start: 0, end: total, in: 0, out: total, enabled: true }] });
    }
  } else {
    /** @type {{ key: string, name: string, sourceTrack?: number }[]} */
    const groups = sourceTracks
      ? sourceAudioGroups([...film.sounds, ...nestedClips.map(({ picture }) => ({ id: picture.id, track: picture.track }))])
      : ROLE_ORDER.map((role) => ({ key: role, name: ROLE_NAME[role] }));
    /** @type {Map<string, { start: number, end: number, clip: NleClip }[]>} */
    const byGroup = new Map();
    for (const s of film.sounds) {
      if (s.within !== undefined && sequenced.has(s.within) && !soundOut) continue;
      const length = (s.to - s.from) / s.speed;
      if (!(length > 0)) continue;
      const slice = opts.draftAudioSlices && opts.media === 'copy' && opts.footage === 'render'
        ? draftAudioSlice(s, rate.fps, total) : null;
      const span = slice ?? frameSpan(s.at, s.at + length, rate);
      const len = span.end - span.start;
      if (len <= 0) continue;
      const linked = s.picture ? footage.get(s.picture) : undefined;
      /* a sound made for the export plays from its own start, at its own pace: it goes with the picture it was recorded with */
      const paired = linked && Math.abs(linked.picture.at - s.at) < 0.002
        && (s.extracted || (Math.abs(s.speed - (editable ? linked.picture.speed : 1)) < 1e-6 && Math.abs(linked.picture.from - s.from) < 0.002));
      // A selected second stream is a separate WAV even when it shares every cut with the picture.
      const own = paired && !s.extracted && linked.picture.path === s.path;
      const renderedSound = own && (linked.file.job.kind === 'draft-timed-footage' || (linked.file.job.kind === 'render' && linked.file.job.audio));
      /** @type {NleFile} */
      let file;
      let inFrame;
      const faded = Boolean(s.fade && (s.fade[0] > 0 || s.fade[1] > 0));
      const leveled = Boolean(s.levels?.length);
      const bakeSound = !renderedSound && (s.reverse || s.curve || (!editable && (Math.abs(s.speed - 1) > 1e-6 || faded || leveled)));
      if (slice) {
        const { fromSample, count, lead, samples } = slice;
        file = addFile({ ...mediaPath(`${stemOf(s.src)} - timed audio`, 'wav'), durationFrames: len,
          job: { kind: 'draft-audio-slice', from: s.path, fromSample, count, lead, samples },
          audio: { channels: /** @type {number} */ (s.facts?.channels), sampleRate: 48_000 } });
        inFrame = 0;
      } else if (bakeSound) {
        /* another speed: an editor would play the source at its own speed, so the part played comes slowed or sped
           (its pitch kept), as the film plays it, as a WAV of its own exactly as long as its clip: the source seconds
           its frames take, as the picture of a clip at another speed is rendered. A sound that fades too: its
           keyframes then count from the file's first frame, the clip's */
        const named = `${stemOf(s.src)}${Math.abs(s.speed - 1) > 1e-6 ? ` x${round6(s.speed)}` : ''}${faded ? ' fade' : ''}${leveled ? ' volume' : ''}${s.reverse ? ' reverse' : ''}${s.curve ? ' curve' : ''}`;
        const seconds = len / rate.fps;
        const segment = s.curve
          ? { from: s.from, to: s.to, curve: s.curve, ...(s.reverse ? { reverse: true } : {}) }
          : s.reverse
          ? { from: Math.max(s.from, s.to - seconds * s.speed), to: s.to, reverse: true }
          : { from: s.from, to: s.from + seconds * s.speed };
        file = addFile({
          ...mediaPath(named, 'wav'), durationFrames: len,
          job: { kind: 'transcode', from: s.path, to: 'wav', segment: { ...segment, speed: s.speed, seconds } },
          audio: { channels: s.curve ? 2 : s.facts?.channels ?? 2, sampleRate: 48_000 },
        });
        inFrame = 0;
      } else {
        inFrame = renderedSound ? linked.clip.in : toFrame(s.from, rate);
        file = own && linked ? linked.file : sourceFile(s, 'audio', inFrame + Math.round(len * (editable ? s.speed : 1)));
      }
      if (!file.audio) continue;
      const speed = renderedSound ? linked.clip.speed ?? 1 : editable && !bakeSound ? s.speed : 1;
      const pairedSlow = own && linked && s.picture && pairedEnds.get(s.picture) === s && linked.file === file
        && linked.clip.fcpxmlSourceFrames !== undefined && linked.clip.start === span.start && linked.clip.end === span.end;
      const trim = renderedSound ? undefined : slowSource(file, s, len, speed, Boolean(pairedSlow));
      const cut = renderedSound ? { start: linked.clip.start, end: linked.clip.end, in: linked.clip.in, out: linked.clip.out }
        : trim ? { ...span, in: trim.start, out: trim.end } : sourceCut(file, s, span, speed, inFrame);
      if (!cut) continue;
      const maxGain = opts.editable ? DRAFT_GAIN_MAX : 3.98109;
      /** @type {NleClip} */
      const clip = {
        id: clipId(), name: s.id, fileId: file.id, ...cut,
        ...(speed !== 1 ? { speed } : {}),
        enabled: s.enabled,
        ...(sourceTracks && s.sourceRow ? { sourceRow: s.sourceRow } : {}),
        ...(Math.abs(s.volume - 1) > 1e-6 ? { gain: round6(Math.min(maxGain, Math.max(0, s.volume))) } : {}),
      };
      // Markers refer to the original recording. The encoder's segment can be rounded to sequence frames,
      // or even be a second cut of an already processed WAV (e.g. a changed voice with a fade).
      if (s.bakedFrom) clip.bakedFrom = s.bakedFrom;
      else if (file.job.kind === 'transcode' && file.job.segment) {
        clip.bakedFrom = { from: s.from, to: s.to, speed: s.speed, curve: s.curve, reverse: s.reverse };
      }
      const level = Math.min(3.98109, s.volume);
      if (trim) clip.fcpxmlSourceFrames = trim.limit;
      else if (renderedSound) {
        if (linked.clip.draftSourceRange) clip.draftSourceRange = { ...linked.clip.draftSourceRange };
      } else sourceTrim(clip, file, s);
      const frames = clip.end - clip.start;
      if (leveled && s.levels) {
        clip.levels = levelKeyframes(faded ? s.fade ?? null : null, s.levels, frames, level, rate);
        const usOf = (/** @type {number} */ frame) => Math.round((frame * 1e6) / rate.fps);
        const srcRange = clip.draftSourceRange ?? { start: usOf(clip.in), duration: Math.max(0, usOf(clip.out) - usOf(clip.in)) };
        const leadSec = renderedSound
          ? linked?.file.job.kind === 'draft-timed-footage'
            ? (linked.file.job.start - s.from) / s.speed
            : linked?.file.job.kind === 'render' && linked.file.job.time
            ? (linked.file.job.time[0] + srcRange.start / 1e6 - s.from) / speed
            : linked?.file.job.kind === 'render' && linked.file.job.fullSource
            ? (srcRange.start / 1e6 - s.from) / speed
            : 0
          : !bakeSound && !slice && !s.reverse && !s.curve && !s.bakedFrom
          ? (srcRange.start / 1e6 - s.from) / speed
          : 0;
        const segDurationSec = Math.max(0, (srcRange.duration / 1e6) / speed);
        clip.volumeKeys = draftVolumeKeys(s.levels, leadSec, segDurationSec, Math.min(DRAFT_GAIN_MAX, Math.max(0, s.volume)), rate);
      } else if (faded && s.fade) clip.levels = fadeKeyframes(s.fade, frames, level, rate);
      if (faded && s.fade) clip.fadeFrames = fadeFrames(s.fade, frames, rate);
      if (paired && linked && !sourceTracks) {
        linked.clip.linkGroup = `link-${linked.clip.id}`;
        clip.linkGroup = linked.clip.linkGroup;
      }
      if (sourceTracks && s.picture) clip.linkGroup = `footage-${s.picture}`;
      const group = sourceTracks ? `track-${s.track}` : s.role;
      const list = byGroup.get(group) ?? [];
      list.push({ start: clip.start, end: clip.end, clip });
      byGroup.set(group, list);
    }
    /* a clip of another timeline: its sequence's sound as well, linked to its picture, as an editor nests a sequence */
    for (const { clip: picture, picture: p, nested } of nestedClips) {
      const volume = nested.volume ?? 1;
      const maxNestedGain = opts.editable ? DRAFT_GAIN_MAX : 3.98109;
      /** @type {NleClip} */
      const clip = { id: clipId(), name: p.id, fileId: '', sequence: nested.key, start: picture.start, end: picture.end, in: picture.in, out: picture.out,
        enabled: picture.enabled && nested.heard !== false, ...(picture.speed ? { speed: picture.speed } : {}),
        ...(Math.abs(volume - 1) > 1e-6 ? { gain: round6(Math.min(maxNestedGain, Math.max(0, volume))) } : {}) };
      picture.linkGroup = `link-${picture.id}`;
      clip.linkGroup = picture.linkGroup;
      const group = sourceTracks ? `track-${p.track}` : 'footage';
      byGroup.set(group, [...(byGroup.get(group) ?? []), { start: clip.start, end: clip.end, clip }]);
    }
    for (const group of groups) {
      const items = (byGroup.get(group.key) ?? []).sort((a, b) => a.start - b.start);
      if (!items.length) continue;
      /* the role is what names a role's track: kept where OTIO has no field for it (metadata.openfilm.role) */
      const role = group.key in ROLE_NAME ? /** @type {import('./nle.mjs').SoundRole} */ (group.key) : undefined;
      const lanes = allocateLanes(items);
      const count = Math.max(0, ...lanes) + 1;
      for (let lane = 0; lane < count; lane++) {
        const clips = items.filter((_, i) => lanes[i] === lane).map((v) => v.clip);
        audio.push({ name: count > 1 ? `${group.name} ${lane + 1}` : group.name, enabled: clips.some((c) => c.enabled), clips,
          ...(role !== undefined ? { role } : {}),
          ...(group.sourceTrack !== undefined ? { sourceTrack: group.sourceTrack } : {}) });
      }
    }
  }

  const end = Math.max(total, ...video.flatMap((t) => t.clips.map((c) => c.end)), ...audio.flatMap((t) => t.clips.map((c) => c.end)));
  return { name: opts.title || 'OpenFilm', rate, width: stage.w, height: stage.h, durationFrames: end, video, audio, files, ...(opts.key !== undefined ? { key: opts.key } : {}) };
}

/**
 * A sound's fades as Audio Levels keyframes over its `frames`: silent at its first frame, its level `gain` once faded
 * in, again where it starts to fade out, silent at its end. @param {[number, number]} fade film seconds
 * @param {number} frames @param {number} gain @param {NleRate} rate
 */
export function fadeKeyframes(fade, frames, gain, rate) {
  const fin = Math.min(frames, toFrame(fade[0], rate)), fout = Math.min(frames - fin, toFrame(fade[1], rate));
  const g = round6(gain);
  /** @type {{ when: number, value: number }[]} */
  const keys = [];
  if (fin > 0) keys.push({ when: 0, value: 0 }, { when: fin, value: g });
  else keys.push({ when: 0, value: g });
  if (fout > 0) {
    if (frames - fout > (keys.at(-1)?.when ?? 0)) keys.push({ when: frames - fout, value: g });
    keys.push({ when: frames, value: 0 });
  }
  return keys;
}

/** A sound's fades in and out in frames of its `frames`, as fadeKeyframes counts them. @param {[number, number]} fade @param {number} frames @param {NleRate} rate @returns {[number, number]} */
export function fadeFrames(fade, frames, rate) {
  const fin = Math.min(frames, toFrame(fade[0], rate));
  return [fin, Math.min(frames - fin, toFrame(fade[1], rate))];
}

/** How many straight steps a stretch between two volume points goes in, as keyframes (an editor goes straight between them). */
const LEVEL_STEPS = 8;
/** As many for a stretch with a curve of its own (ease-in, ease-out, ease-in-out): within a tenth of a dB of it. */
const CURVE_STEPS = 16;

/**
 * A sound's gain as keyframes over its `frames`: its level `gain` times its volume over its time (`levels`, film seconds
 * into it, each point's curve to the next as film-doc levelAt hears it) and its fades when given (ramps as
 * fadeKeyframes'): at its first and last frame, at each corner of its fades, at each of its volume's points and
 * LEVEL_STEPS steps between two (CURVE_STEPS where the stretch curves), a keyframe where the gain stops going straight.
 * @param {[number, number] | null} fade film seconds @param {[number, number, string?][]} levels @param {number} frames
 * @param {number} gain @param {NleRate} rate @returns {{ when: number, value: number }[]}
 */
export function levelKeyframes(fade, levels, frames, gain, rate) {
  const [fin, fout] = fade ? fadeFrames(fade, frames, rate) : [0, 0];
  const at = new Set([0, frames]);
  if (fin > 0) at.add(fin);
  if (fout > 0) at.add(frames - fout);
  for (let i = 0; i < levels.length; i++) {
    const from = levels[i][0] * rate.fps;
    at.add(Math.round(from));
    const next = levels[i + 1];
    if (!next || next[1] === levels[i][1]) continue;
    const steps = levels[i][2] ? CURVE_STEPS : LEVEL_STEPS;
    for (let k = 1; k < steps; k++) at.add(Math.round(from + ((next[0] * rate.fps - from) * k) / steps));
  }
  const ramp = (/** @type {number} */ f) => {
    let g = 1;
    if (fin > 0) g = Math.min(g, f / fin);
    if (fout > 0) g = Math.min(g, (frames - f) / fout);
    return Math.max(0, Math.min(1, g));
  };
  const keys = [...at].filter((f) => f >= 0 && f <= frames).sort((a, b) => a - b)
    .map((f) => ({ when: f, value: round6(gain * ramp(f) * levelAt(levels, f / rate.fps)) }));
  /* a keyframe the line goes straight through (the same level on both sides) says nothing */
  return keys.filter((k, i) => i === 0 || i === keys.length - 1 || !(k.value === keys[i - 1].value && k.value === keys[i + 1].value));
}

/** 剪映 / CapCut linear volume ceiling (1000% = 10.0). */
const DRAFT_GAIN_MAX = 10;
const DRAFT_CURVE_MIN_SEC = 0.004;
const DRAFT_CURVE_MAX_DEPTH = 4;
const DRAFT_CURVE_DB_TOL = 0.5;

/**
 * Volume keyframes (`{ when, value }`, `when` in unrounded sequence frames from the exported segment's start) for
 * editors that store microsecond offsets (`jianying.mjs`): preserves every authored corner in `[leadSec, leadSec + durationSec]`
 * without rounding onto integer video frames, anchors the segment's edges, and subdivides an interval only where
 * OpenFilm's curve bends perceptibly (> 0.5 dB) away from a straight line.
 * @param {[number, number, string?][]} levels @param {number} leadSec @param {number} durationSec
 * @param {number} gain @param {NleRate} rate @returns {{ when: number, value: number }[]}
 */
export function draftVolumeKeys(levels, leadSec, durationSec, gain, rate) {
  const clamp = (/** @type {number} */ v) => round6(Math.min(DRAFT_GAIN_MAX, Math.max(0, v)));
  const endSec = leadSec + Math.max(0, durationSec);
  if (!(durationSec > 0)) return [{ when: 0, value: clamp(gain * levelAt(levels, leadSec)) }];

  const eps = 5e-7;
  /** @type {number[]} */
  const corners = [leadSec];
  for (const [t] of levels) {
    if (t > leadSec + eps && t < endSec - eps && t - corners[corners.length - 1] > eps) corners.push(t);
  }
  if (endSec - corners[corners.length - 1] > eps) corners.push(endSec);

  const floor = 0.01 * Math.max(1, gain);
  const needsSplit = (/** @type {number} */ a, /** @type {number} */ va, /** @type {number} */ b, /** @type {number} */ vb) => {
    if (b - a < DRAFT_CURVE_MIN_SEC) return false;
    for (const p of [0.25, 0.5, 0.75]) {
      const vTrue = gain * levelAt(levels, a + (b - a) * p);
      const vLin = va + (vb - va) * p;
      const db = Math.abs(20 * Math.log10((Math.max(0, vTrue) + floor) / (Math.max(0, vLin) + floor)));
      if (db > DRAFT_CURVE_DB_TOL) return true;
    }
    return false;
  };

  /** @type {{ when: number, value: number }[]} */
  const out = [];
  /** @param {number} a @param {number} va @param {number} b @param {number} vb @param {number} depth */
  const emitBetween = (a, va, b, vb, depth) => {
    if (depth < DRAFT_CURVE_MAX_DEPTH && needsSplit(a, va, b, vb)) {
      const m = (a + b) / 2;
      const vm = gain * levelAt(levels, m);
      emitBetween(a, va, m, vm, depth + 1);
      out.push({ when: (m - leadSec) * rate.fps, value: clamp(vm) });
      emitBetween(m, vm, b, vb, depth + 1);
    }
  };

  for (let i = 0; i < corners.length; i++) {
    const t = corners[i];
    const vt = gain * levelAt(levels, t);
    out.push({ when: (t - leadSec) * rate.fps, value: clamp(vt) });
    if (i + 1 < corners.length) {
      const next = corners[i + 1];
      emitBetween(t, vt, next, gain * levelAt(levels, next), 0);
    }
  }
  return out;
}

/* ── xmeml ──────────────────────────────────────────────────────────────── */

/** @param {string} text */
export const xmlEscape = (text) => text
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

/** An absolute path as xmeml writes it: `file://localhost/Users/…`, each part percent-encoded. @param {string} path */
export const nlePathUrl = (path) => pathToFileURL(path).href.replace(/^file:\/\/\//, 'file://localhost/');

const bool = (/** @type {boolean} */ v) => (v ? 'TRUE' : 'FALSE');
const num = (/** @type {number} */ n) => String(round6(n));
const rateXml = (/** @type {NleRate} */ rate, /** @type {string} */ pad) => `${pad}<rate>\n${pad}  <timebase>${rate.timebase}</timebase>\n${pad}  <ntsc>${bool(rate.ntsc)}</ntsc>\n${pad}</rate>`;
const timecodeXml = (/** @type {NleRate} */ rate, /** @type {string} */ pad, /** @type {NleTimecode | undefined} */ source = undefined) => [
  `${pad}<timecode>`, rateXml(source?.rate ?? rate, `${pad}  `),
  `${pad}  <string>${xmlEscape(source?.value ?? '00:00:00:00')}</string>`,
  // xmeml accepts the string and its own rate without a second, potentially conflicting frame count.
  ...(source ? [] : [`${pad}  <frame>0</frame>`]),
  `${pad}  <displayformat>${source?.value.includes(';') ? 'DF' : 'NDF'}</displayformat>`, `${pad}</timecode>`,
].join('\n');

/** @param {NleFile} file @param {NleRate} rate @param {string} pad */
function fileXml(file, rate, pad) {
  const native = file.nativeRate ?? rate;
  const duration = mediaFrames(file, rate);
  const lines = [
    `${pad}<file id="${xmlEscape(file.id)}">`,
    `${pad}  <name>${xmlEscape(file.name)}</name>`,
    `${pad}  <pathurl>${xmlEscape(nlePathUrl(file.path))}</pathurl>`,
    rateXml(native, `${pad}  `),
    `${pad}  <duration>${duration}</duration>`,
    timecodeXml(native, `${pad}  `, file.timecode),
    `${pad}  <media>`,
  ];
  if (file.video) {
    lines.push(`${pad}    <video>`, `${pad}      <samplecharacteristics>`, rateXml(native, `${pad}        `),
      `${pad}        <width>${file.video.w}</width>`, `${pad}        <height>${file.video.h}</height>`,
      `${pad}        <anamorphic>FALSE</anamorphic>`, `${pad}        <pixelaspectratio>square</pixelaspectratio>`,
      `${pad}        <fielddominance>none</fielddominance>`, `${pad}      </samplecharacteristics>`, `${pad}    </video>`);
  }
  if (file.audio) {
    lines.push(`${pad}    <audio>`, `${pad}      <samplecharacteristics>`, `${pad}        <depth>16</depth>`,
      `${pad}        <samplerate>${file.audio.sampleRate}</samplerate>`, `${pad}      </samplecharacteristics>`,
      `${pad}      <channelcount>${file.audio.channels}</channelcount>`, `${pad}    </audio>`);
  }
  lines.push(`${pad}  </media>`, `${pad}</file>`);
  return lines.join('\n');
}

/**
 * Audio Levels: a sound clip's level, linear, and its keyframes (its fades) when it has them.
 * @param {number} gain @param {string} pad @param {NleClip['levels']} [keys]
 */
const levelXml = (gain, pad, keys) => [
  `${pad}<filter>`, `${pad}  <effect>`, `${pad}    <name>Audio Levels</name>`, `${pad}    <effectid>audiolevels</effectid>`,
  `${pad}    <effectcategory>audiolevels</effectcategory>`, `${pad}    <effecttype>audiolevels</effecttype>`, `${pad}    <mediatype>audio</mediatype>`,
  `${pad}    <parameter>`, `${pad}      <parameterid>level</parameterid>`, `${pad}      <name>Level</name>`,
  `${pad}      <valuemin>0</valuemin>`, `${pad}      <valuemax>3.98109</valuemax>`, `${pad}      <value>${num(gain)}</value>`,
  ...(keys ?? []).flatMap((k) => [`${pad}      <keyframe>`, `${pad}        <when>${k.when}</when>`, `${pad}        <value>${num(k.value)}</value>`, `${pad}      </keyframe>`]),
  `${pad}    </parameter>`, `${pad}  </effect>`, `${pad}</filter>`,
].join('\n');

/** Basic Motion: scale and center. @param {NonNullable<NleClip['motion']>} m @param {string} pad */
const motionXml = (m, pad) => [
  `${pad}<filter>`, `${pad}  <effect>`, `${pad}    <name>Basic Motion</name>`, `${pad}    <effectid>basic</effectid>`,
  `${pad}    <effectcategory>motion</effectcategory>`, `${pad}    <effecttype>motion</effecttype>`, `${pad}    <mediatype>video</mediatype>`,
  `${pad}    <parameter>`, `${pad}      <parameterid>scale</parameterid>`, `${pad}      <name>Scale</name>`,
  `${pad}      <valuemin>0</valuemin>`, `${pad}      <valuemax>1000</valuemax>`, `${pad}      <value>${num(m.scale)}</value>`, `${pad}    </parameter>`,
  `${pad}    <parameter>`, `${pad}      <parameterid>center</parameterid>`, `${pad}      <name>Center</name>`,
  `${pad}      <value>`, `${pad}        <horiz>${num(m.center.h)}</horiz>`, `${pad}        <vert>${num(m.center.v)}</vert>`, `${pad}      </value>`,
  `${pad}    </parameter>`, `${pad}  </effect>`, `${pad}</filter>`,
].join('\n');

/** Opacity, 0–100, with its keyframes: a picture's fades. @param {{ when: number, value: number }[]} keys @param {string} pad */
const opacityXml = (keys, pad) => [
  `${pad}<filter>`, `${pad}  <effect>`, `${pad}    <name>Opacity</name>`, `${pad}    <effectid>opacity</effectid>`,
  `${pad}    <effectcategory>motion</effectcategory>`, `${pad}    <effecttype>motion</effecttype>`, `${pad}    <mediatype>video</mediatype>`,
  `${pad}    <parameter>`, `${pad}      <parameterid>opacity</parameterid>`, `${pad}      <name>Opacity</name>`,
  `${pad}      <valuemin>0</valuemin>`, `${pad}      <valuemax>100</valuemax>`, `${pad}      <value>100</value>`,
  ...keys.flatMap((k) => [`${pad}      <keyframe>`, `${pad}        <when>${k.when}</when>`, `${pad}        <value>${num(k.value)}</value>`, `${pad}      </keyframe>`]),
  `${pad}    </parameter>`, `${pad}  </effect>`, `${pad}</filter>`,
].join('\n');

/** Native constant-speed effect: cuts still address the complete original media. */
const speedXml = (/** @type {number} */ speed, /** @type {'video' | 'audio'} */ media, /** @type {string} */ pad) => [
  `${pad}<filter>`, `${pad}  <effect>`, `${pad}    <name>Time Remap</name>`, `${pad}    <effectid>timeremap</effectid>`,
  `${pad}    <effectcategory>motion</effectcategory>`, `${pad}    <effecttype>motion</effecttype>`, `${pad}    <mediatype>${media}</mediatype>`,
  ...[['variablespeed', '0'], ['speed', num(speed * 100)], ['reverse', 'FALSE'], ['frameblending', 'FALSE']].flatMap(([id, value]) => [
    `${pad}    <parameter authoringApp="PremierePro">`, `${pad}      <parameterid>${id}</parameterid>`,
    `${pad}      <name>${id}</name>`, `${pad}      <value>${value}</value>`, `${pad}    </parameter>`,
  ]),
  `${pad}  </effect>`, `${pad}</filter>`,
].join('\n');

/**
 * The timelines of an export each after those it plays as a clip (`sequence`): an editor reads a nested sequence whole
 * before a clip refers to it. Otherwise in their order. @param {readonly NleTimeline[]} timelines
 */
export function nestedFirst(timelines) {
  const byKey = new Map(timelines.flatMap((t) => (t.key !== undefined ? [[t.key, t]] : [])));
  /** @type {NleTimeline[]} */
  const out = [];
  const visit = (/** @type {NleTimeline} */ t, /** @type {Set<NleTimeline>} */ path) => {
    if (out.includes(t) || path.has(t)) return;
    path.add(t);
    for (const track of [...t.video, ...t.audio]) for (const clip of track.clips) {
      const inner = clip.sequence !== undefined ? byKey.get(clip.sequence) : undefined;
      if (inner) visit(inner, path);
    }
    out.push(t);
  };
  for (const t of timelines) visit(t, new Set());
  return out;
}

/**
 * The timeline as an xmeml v4 document, or several timelines as one project of sequences (`name` its name). A file is
 * written whole the first time a clip uses it and referred to after, in whichever sequence (one source used three
 * times is one source in the editor, not three). A timeline another plays is a nested sequence written whole in the
 * clip that first plays it in each sequence of the project, and referred to by its id after, as Premiere Pro and Final
 * Cut Pro 7 write one: DaVinci Resolve imports one sequence of a project at a time and drops a clip whose sequence is
 * written elsewhere (seen in Resolve 21, 2026-12-07); its own row in the project would only list it twice in
 * Resolve's choice of sequence, which lists the nested ones too. Links name the other clip's track and place (both
 * from 1), so audio channels must be laid out before any clips are written.
 * @param {NleTimeline | readonly NleTimeline[]} timelines @param {{ name?: string }} [opts]
 */
export function xmemlDocument(timelines, opts = {}) {
  /** @type {readonly NleTimeline[]} */
  const list = Array.isArray(timelines) ? timelines : [/** @type {NleTimeline} */ (timelines)];
  const files = new Map(list.flatMap((t) => t.files.map((f) => [f.id, f])));
  const byKey = new Map(list.flatMap((t) => (t.key !== undefined ? [[t.key, t]] : [])));
  const sequenceIds = new Map(list.map((t, i) => [t, `sequence-${i + 1}`]));
  /** the timelines another of them plays: nested in it, not a row of the project of their own */
  const played = new Set(list.flatMap((t) => [...t.video, ...t.audio].flatMap((track) => track.clips.flatMap((clip) => {
    const inner = clip.sequence !== undefined ? byKey.get(clip.sequence) : undefined;
    return inner && inner !== t ? [inner] : [];
  }))));
  const top = list.filter((t) => !played.has(t));
  /* a nested sequence is heard as its mix, in stereo */
  const channelsOf = (/** @type {NleClip} */ clip) => (clip.sequence !== undefined ? 2 : files.get(clip.fileId)?.audio?.channels ?? 1);
  const written = new Set();
  /** @param {NleTimeline} timeline @param {Set<NleTimeline>} whole the nested sequences written whole so far in the project's sequence it is in @returns {string[]} */
  const sequenceXml = (timeline, whole) => {
    /** @typedef {{ index: number, count: number }} AudioChannel */
    /** @type {{ track: NleTrack, channel?: AudioChannel }[]} */
    const audioTracks = timeline.audio.flatMap((track) => {
      const count = track.clips.reduce((max, clip) => Math.max(max, channelsOf(clip)), 1);
      if (count > 2) return [{ track }];
      /* Premiere stores a stereo track as two adjacent XML tracks. Each half reads its own source channel.
         In a mixed track, the mono clips appear only once. */
      return Array.from({ length: count }, (_, offset) => {
        const index = offset + 1;
        const clips = track.clips.filter((clip) => channelsOf(clip) >= index).map((clip) => channelsOf(clip) === 2 ? {
          ...clip, id: index === 1 ? clip.id : `${clip.id}-ch2`, linkGroup: clip.linkGroup ?? clip.id,
        } : clip);
        return { track: { ...track, clips }, channel: { index, count } };
      });
    });
    /** @type {Map<string, { clip: NleClip, media: 'video' | 'audio', track: number, index: number }[]>} */
    const groups = new Map();
    const place = (/** @type {NleTrack[]} */ tracks, /** @type {'video' | 'audio'} */ media) => tracks.forEach((t, ti) => t.clips.forEach((clip, ci) => {
      if (clip.linkGroup) groups.set(clip.linkGroup, [...(groups.get(clip.linkGroup) ?? []), { clip, media, track: ti + 1, index: ci + 1 }]);
    }));
    place(timeline.video, 'video');
    place(audioTracks.map(({ track }) => track), 'audio');
    const rate = timeline.rate;

    const clipXml = (/** @type {NleClip} */ clip, /** @type {'video' | 'audio'} */ media, /** @type {string} */ pad, /** @type {AudioChannel | undefined} */ channel) => {
      const nested = clip.sequence !== undefined ? byKey.get(clip.sequence) : undefined;
      const file = nested ? null : files.get(clip.fileId);
      if (!file && !nested) throw new Error(`clip ${clip.id} points at a missing ${clip.sequence !== undefined ? `sequence ${clip.sequence}` : `file ${clip.fileId}`}`);
      /* Sequence placement uses sequence frames; original-media cuts use that file's native frame clock (a nested
         sequence's, its own) */
      const native = (nested ? nested.rate : file?.nativeRate) ?? rate;
      const sourceFrame = (/** @type {number} */ frame) => Math.round(frame / rate.fps * native.fps);
      const duration = file ? mediaFrames(file, rate) : Math.max(1, sourceFrame(/** @type {NleTimeline} */ (nested).durationFrames));
      // The final frame of a 60 fps edit of 24 fps footage can round to [24, 24) on the file's clock.
      const first = Math.min(duration - 1, clip.nativeRange?.start ?? sourceFrame(clip.in));
      const last = Math.max(first + 1, Math.min(duration, clip.nativeRange?.end ?? sourceFrame(clip.out)));
      const channelType = channel ? ` premiereChannelType="${channelsOf(clip) === 1 ? 'mono' : 'stereo'}"` : '';
      const lines = [
        `${pad}<clipitem id="${xmlEscape(clip.id)}"${channelType}>`, `${pad}  <name>${xmlEscape(clip.name)}</name>`,
        `${pad}  <enabled>${bool(clip.enabled)}</enabled>`, `${pad}  <duration>${duration}</duration>`,
        rateXml(native, `${pad}  `),
        `${pad}  <start>${clip.start}</start>`, `${pad}  <end>${clip.end}</end>`, `${pad}  <in>${first}</in>`, `${pad}  <out>${last}</out>`,
      ];
      if (media === 'video' && file) {
        lines.push(`${pad}  <alphatype>${file.video?.alpha ? 'straight' : 'none'}</alphatype>`, `${pad}  <pixelaspectratio>square</pixelaspectratio>`, `${pad}  <anamorphic>FALSE</anamorphic>`);
      }
      if (nested && whole.has(nested)) lines.push(`${pad}  <sequence id="${xmlEscape(/** @type {string} */ (sequenceIds.get(nested)))}"/>`);
      else if (nested) {
        whole.add(nested);
        lines.push(...sequenceXml(nested, whole).join('\n').split('\n').map((line) => `${pad}  ${line.slice(2)}`));
      }
      else if (written.has(/** @type {NleFile} */ (file).id)) lines.push(`${pad}  <file id="${xmlEscape(/** @type {NleFile} */ (file).id)}"/>`);
      else { written.add(/** @type {NleFile} */ (file).id); lines.push(fileXml(/** @type {NleFile} */ (file), rate, `${pad}  `)); }
      if (media === 'audio') {
        lines.push(`${pad}  <sourcetrack>`, `${pad}    <mediatype>audio</mediatype>`, `${pad}    <trackindex>${channel?.index ?? 1}</trackindex>`, `${pad}  </sourcetrack>`);
        if (clip.gain != null || clip.levels) lines.push(levelXml(clip.gain ?? 1, `${pad}  `,
          clip.levels?.map((key) => {
            const delta = key.when * (clip.speed ?? 1);
            return { ...key, when: clip.nativeRange ? clip.nativeRange.start + sourceFrame(delta) : sourceFrame(clip.in + delta) };
          })));
      } else {
        if (clip.motion) lines.push(motionXml(clip.motion, `${pad}  `));
        /* DaVinci Resolve reads a picture's keys as its in point and then its frames on the sequence's clock, whatever its
           speed or its file's rate (checked in Resolve Studio 21 against 30 fps footage at 2x in a 25 fps sequence) */
        if (clip.opacity) lines.push(opacityXml(clip.opacity.map((key) => ({ ...key, when: first + key.when })), `${pad}  `));
      }
      if (clip.speed !== undefined && Math.abs(clip.speed - 1) > 1e-6) lines.push(speedXml(clip.speed, media, `${pad}  `));
      const group = clip.linkGroup ? groups.get(clip.linkGroup) : undefined;
      if (group && group.length > 1) {
        for (const p of group) {
          lines.push(`${pad}  <link>`, `${pad}    <linkclipref>${xmlEscape(p.clip.id)}</linkclipref>`, `${pad}    <mediatype>${p.media}</mediatype>`,
            `${pad}    <trackindex>${p.track}</trackindex>`, `${pad}    <clipindex>${p.index}</clipindex>`,
            ...(p.media === 'audio' ? [`${pad}    <groupindex>1</groupindex>`] : []), `${pad}  </link>`);
        }
      }
      lines.push(`${pad}</clipitem>`);
      return lines.join('\n');
    };

    const trackXml = (/** @type {NleTrack} */ track, /** @type {'video' | 'audio'} */ media, /** @type {string} */ pad, /** @type {AudioChannel | undefined} */ channel) => [
      channel ? `${pad}<track currentExplodedTrackIndex="${channel.index - 1}" totalExplodedTrackCount="${channel.count}" premiereTrackType="${channel.count === 1 ? 'Mono' : 'Stereo'}">`
        : media === 'audio' ? `${pad}<track premiereTrackType="Stereo">` : `${pad}<track>`,
      ...(channel ? [`${pad}  <outputchannelindex>${channel.index}</outputchannelindex>`] : []),
      ...track.clips.map((c) => clipXml(c, media, `${pad}  `, channel)),
      `${pad}  <enabled>${bool(track.enabled)}</enabled>`, `${pad}  <locked>FALSE</locked>`, `${pad}</track>`,
    ].join('\n');

    const p = '        ';
    const exploded = audioTracks.some(({ channel }) => channel) ? ' explodedTracks="true"' : '';
    const outputs = [1, 2].map((index) => `${p}  <group><index>${index}</index><numchannels>1</numchannels><downmix>0</downmix><channel><index>${index}</index></channel></group>`);
    return [
      `  <sequence id="${sequenceIds.get(timeline)}"${exploded}>`,
      `    <name>${xmlEscape(timeline.name)}</name>`, `    <duration>${timeline.durationFrames}</duration>`,
      rateXml(rate, '    '), timecodeXml(rate, '    '), '    <in>-1</in>', '    <out>-1</out>', '    <media>', '      <video>',
      `${p}<format>`, `${p}  <samplecharacteristics>`, rateXml(rate, `${p}    `),
      `${p}    <width>${timeline.width}</width>`, `${p}    <height>${timeline.height}</height>`,
      `${p}    <anamorphic>FALSE</anamorphic>`, `${p}    <pixelaspectratio>square</pixelaspectratio>`, `${p}    <fielddominance>none</fielddominance>`,
      `${p}  </samplecharacteristics>`, `${p}</format>`,
      ...timeline.video.map((t) => trackXml(t, 'video', p, undefined)),
      '      </video>', '      <audio>', `${p}<numOutputChannels>2</numOutputChannels>`,
      `${p}<format>`, `${p}  <samplecharacteristics>`, `${p}    <depth>16</depth>`, `${p}    <samplerate>48000</samplerate>`, `${p}  </samplecharacteristics>`, `${p}</format>`,
      ...(exploded ? [`${p}<outputs>`, ...outputs, `${p}</outputs>`] : []),
      ...audioTracks.map(({ track, channel }) => trackXml(track, 'audio', p, channel)),
      '      </audio>', '    </media>',
      ...(timeline.sequenceMarkers ?? []).map((marker) =>
        `    <marker><name>${xmlEscape(marker.name)}</name><in>${marker.frame}</in><out>-1</out></marker>`),
      '  </sequence>',
    ];
  };
  const head = ['<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE xmeml>', '<xmeml version="4">'];
  if (list.length === 1) return [...head, ...sequenceXml(list[0], new Set()), '</xmeml>', ''].join('\n');
  /* several: one project, its sequences side by side in its bin (each line of them moved in two levels) */
  const inside = top.flatMap((t) => sequenceXml(t, new Set())).join('\n').split('\n').map((line) => `    ${line}`);
  return [...head, '  <project>', `    <name>${xmlEscape(opts.name || top[top.length - 1].name)}</name>`, '    <children>', ...inside,
    '    </children>', '  </project>', '</xmeml>', ''].join('\n');
}

/* ── the sources ────────────────────────────────────────────────────────── */

/**
 * One ffprobe of a source: its length, picture size, rate, sound channels, and whether its picture has alpha. What
 * can't be read is missing.
 * @param {string} path @param {boolean} [draftDisplaySize] use display pixels for a draft original
 * @param {AbortSignal} [signal] export that owns this read-only probe
 * @returns {Promise<SourceFacts>}
 */
export function probeSource(path, draftDisplaySize = false, signal = undefined) {
  if (signal?.aborted) return Promise.resolve({});
  return new Promise((done) => {
    const proc = spawn('ffprobe', ['-v', 'error', '-show_entries',
      'format=duration,format_name:format_tags=timecode:stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,channels,sample_rate,pix_fmt,sample_aspect_ratio,color_transfer,color_space,color_primaries,color_range:stream_disposition=attached_pic:stream_tags=alpha_mode,timecode'
        + (draftDisplaySize ? ':format_tags=major_brand:stream=duration,start_time,time_base,field_order:stream_side_data=side_data_type,displaymatrix' : ''),
      '-of', 'json', path], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    // A slow source may not return even the first byte. Wait for close after killing
    // this read-only child so the queue cannot mark the batch cancelled while it still runs.
    const stop = () => { proc.kill('SIGKILL'); };
    signal?.addEventListener('abort', stop, { once: true });
    let out = '', err = '';
    proc.stdout.on('data', (c) => { out += c; });
    proc.stderr.on('data', (c) => { err = (err + c).slice(-4000); });
    /** @param {'spawn' | 'exit' | 'parse'} kind @param {string} detail */
    const fail = (kind, detail) => done({ probeError: { kind, detail: ffprobeOutputTail(detail, 200), stderr: ffprobeOutputTail(err, 1000), stdoutTail: ffprobeOutputTail(out, 1000) } });
    proc.on('error', (e) => { signal?.removeEventListener('abort', stop); if (signal?.aborted) done({}); else fail('spawn', String(e?.message ?? e)); });
    proc.on('close', (code) => {
      signal?.removeEventListener('abort', stop);
      if (signal?.aborted) { done({}); return; }
      /* ffprobe may print an empty JSON object even when opening the input failed. A failed probe
         cannot tell us whether this clip has an audio stream. */
      if (code !== 0) { fail('exit', `ffprobe exited with code ${code}`); return; }
      /** @type {{ format?: { duration?: string, format_name?: string, tags?: Record<string, string> }, streams?: { codec_type?: string, codec_name?: string, width?: number, height?: number, avg_frame_rate?: string, r_frame_rate?: string, start_time?: string, duration?: string, time_base?: string, color_transfer?: string, color_space?: string, color_primaries?: string, color_range?: string, field_order?: string, channels?: number, sample_rate?: string, pix_fmt?: string, sample_aspect_ratio?: string, disposition?: { attached_pic?: number }, side_data_list?: { side_data_type?: string, displaymatrix?: string }[], tags?: Record<string, string> }[] }} */
      let json;
      try { json = parseFfprobeJson(out); } catch (e) { fail('parse', e instanceof FfprobeParseError ? e.tail : 'unparseable output'); return; }
      try {
        const streams = json.streams ?? [];
        /* a cover picture kept in a song is no picture (host.mjs mediaFacts) */
        const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
        const a = streams.find((s) => s.codec_type === 'audio');
        const audio = streams.filter((s) => s.codec_type === 'audio');
        const sounds = audio.length;
        // FFmpeg rejects MP3 below 16 kHz in a standard MP4. The remux maps every audio track.
        const mp4Audio = audio.every((s) => s.codec_name === 'aac' || (s.codec_name === 'mp3' && Number(s.sample_rate) >= 16000));
        const sec = Number(json.format?.duration ?? NaN);
        const still = /image|png|mjpeg|jpeg|bmp|tiff/.test(json.format?.format_name ?? '');
        const fr = (/** @type {string | undefined} */ raw) => { const [n, d] = (raw ?? '').split('/').map(Number); return n && d ? n / d : undefined; };
        const fps = fr(v?.avg_frame_rate) ?? fr(v?.r_frame_rate);
        /* a tag's key is as the file wrote it (TIMECODE, ALPHA_MODE in a remuxed WebM): read without its case */
        const tag = (/** @type {Record<string, string> | undefined} */ tags, /** @type {string} */ name) => Object.entries(tags ?? {}).find(([key]) => key.toLowerCase() === name)?.[1];
        const tagged = (/** @type {Record<string, string> | undefined} */ tags) => tag(tags, 'timecode');
        const timecode = sourceTimecode(tagged(v?.tags) ?? tagged(json.format?.tags)
          ?? tagged(streams.find((s) => s.codec_type === 'data' && tagged(s.tags))?.tags), fps);
        // 剪映 imports the original MOV using its display matrix. Plan placement on the same upright pixel axes.
        // Apply pixel aspect on the original horizontal axis before swapping axes for a pure quarter turn.
        // A draft records integer display pixels, as the Mac image generator reports them.
        const matrix = v?.side_data_list?.find((side) => side.side_data_type === 'Display Matrix')?.displaymatrix;
        const m = matrix?.trim().split('\n').flatMap((line) => (line.split(':')[1] ?? '').trim().split(/\s+/).map(Number));
        const sar = /^([1-9]\d*):([1-9]\d*)$/.exec(v?.sample_aspect_ratio ?? '1:1');
        const displayWidth = v?.width && sar ? Math.floor(v.width * Number(sar[1]) / Number(sar[2])) : 0;
        // Reject corrupt pasp values that would leave less than a pixel on
        // either axis when normalized to square pixels.
        const display = draftDisplaySize && !still && Number.isSafeInteger(displayWidth) && displayWidth > 0
          && (process.platform !== 'darwin' || (displayWidth <= 0x7fffffff && displayWidth <= (v?.width ?? 0) * (v?.height ?? 0)));
        // An upright anamorphic movie can describe the very same picture as a
        // quarter-turned one. Keep coded sizes for other exports and unknown transforms.
        const upright = process.platform === 'darwin' && display && !matrix && json.format?.format_name?.split(',').includes('mov')
          && !/^(avif|avis|hei[cfms]|mif1|msf1)$/.test(json.format.tags?.major_brand ?? '');
        const swap = display
          && m?.length === 9 && m[0] === 0 && Math.abs(m[1]) === 65536 && m[2] === 0 && m[3] === -m[1]
          && m[4] === 0 && m[5] === 0 && m[8] === 1073741824
          && [0, (v?.height ?? 0) * 65536].includes(m[6]) && [0, (v?.width ?? 0) * 65536].includes(m[7]);
        const tick = /^1\/([1-9]\d*)$/.exec(v?.time_base ?? '');
        const alpha = tag(v?.tags, 'alpha_mode') === '1' || /^(yuva|rgba|bgra|argb|abgr|gbrap|ya)/.test(v?.pix_fmt ?? '');
        // VP9 alpha can live in a side stream even when ffprobe reports yuv420p.
        // Leave HDR, higher precision and odd dimensions on the existing MOV path.
        const draftH264 = v?.codec_name === 'vp9' && !alpha && v.pix_fmt === 'yuv420p'
          && v.width && v.height && !(v.width % 2 || v.height % 2)
          && v.color_transfer !== 'smpte2084' && v.color_transfer !== 'arib-std-b67' && v.color_primaries !== 'bt2020';
        done({
          ...(v?.width ? { w: swap ? v.height : upright ? displayWidth : v.width } : {}),
          ...(v?.height ? { h: swap ? displayWidth : v.height } : {}),
          ...(Number.isFinite(sec) && sec > 0 && !still ? { duration: sec } : {}),
          ...(fps && fps < 500 && !still ? { fps } : {}),
          ...(draftDisplaySize && tick && !still && v?.codec_name === 'h264' && v.pix_fmt === 'yuv420p' && v.field_order === 'progressive'
            && v.avg_frame_rate === v.r_frame_rate && fps && fps >= 12 && fps <= 120 && Number(v.start_time) === 0
            && Math.abs(Number(v.duration) - sec) < 0.00001 && !v.side_data_list?.length && streams.filter((s) => s.codec_type === 'video').length === 1
            && (!v.color_range || v.color_range === 'tv')
            && (!v.sample_aspect_ratio || v.sample_aspect_ratio === '1:1') && [v.color_transfer, v.color_space, v.color_primaries].every((value) => !value || value === 'bt709')
            && (!a || (sounds === 1 && [1, 2].includes(a.channels ?? 0) && Number(a.start_time) === 0)) ? { timedSourceTicks: Number(tick[1]) } : {}),
          ...(timecode && !still ? { timecode } : {}),
          hasVideo: Boolean(v),
          hasAudio: Boolean(a),
          ...(a?.channels ? { channels: a.channels } : {}),
          ...(draftDisplaySize && a?.codec_name ? { audioCodec: a.codec_name } : {}),
          ...(a?.sample_rate ? { sampleRate: Number(a.sample_rate) } : {}),
          ...(sounds > 1 ? { sounds } : {}),
          ...((v?.codec_name === 'h264' || v?.codec_name === 'hevc') && mp4Audio
            ? { mp4Copy: v.codec_name } : {}),
          ...(draftH264 ? { draftH264: { color_primaries: v.color_primaries, color_transfer: v.color_transfer,
            color_space: v.color_space, color_range: v.color_range } } : {}),
          alpha,
        });
      } catch {
        done({});
      }
    });
  });
}
