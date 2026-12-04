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
 *   · Fades (film.html `overrides`' `fade`): a picture that fades is rendered, its fades in its alpha; a sound that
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
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { clipKind, declarations, levelAt, pictureRect, soundRole } from '../lib/film-doc.mjs';
import { exactRate } from '../lib/rate.mjs';
import { cssRules } from '../lib/captions.mjs';
import { placeMarkers, xmemlMarkerColor } from './nle-markers.mjs';

/**
 * @typedef {import('../lib/film-doc.mjs').FilmBox} FilmBox
 * @typedef {{ w?: number, h?: number, duration?: number, fps?: number, hasVideo?: boolean, hasAudio?: boolean,
 *   channels?: number, sampleRate?: number, alpha?: boolean, timecode?: NleTimecode, sounds?: number }} SourceFacts
 *   `sounds`: how many sounds the file holds, when more than one (film.html's #track= names one)
 * @typedef {{ opacity: number, rotation: number, exactPixels?: boolean, rectangle?: { left: number, top: number, right: number, bottom: number } }} DraftClipLook
 * @typedef {{ id: string, kind: 'page' | 'video' | 'still', src: string, path: string, at: number, end: number,
 *   from: number, to?: number, speed: number, reverse?: boolean, box?: FilmBox, track: number, hidden: boolean, styled?: boolean, faded?: boolean,
 *   facts: SourceFacts | null, draftLook?: DraftClipLook, animationTiming?: { durations: number[], delays: number[] },
 *   fit?: string, position?: string }} NlePicture
 *   A picture clip: its film seconds [at, end), its source from `from` at `speed`; `facts` its file's (w × h as the
 *   browser shows it), null for a page; `fit` and `position` its `object-fit` and `object-position` as the browser
 *   computes them (contain, centered, when not said)
 * @typedef {'voice' | 'music' | 'sfx' | 'footage'} SoundRole
 *   A sound's stem (see soundStem)
 * @typedef {{ id: string, src: string, path: string, at: number, from: number, to: number, speed: number, volume: number,
 *   enabled: boolean, reverse?: boolean, role: SoundRole, track?: number, sourceRow?: string, picture?: string, facts: SourceFacts | null, fade?: [number, number],
 *   levels?: [number, number][], extracted?: string }} NleSound
 *   A sound: the source seconds [from, to) at `speed`, placed at film second `at`; `picture`: the footage clip it is
 *   the sound of; `fade`: its fades in and out, film seconds (fitted to its length); `levels`: its volume over its time,
 *   `[seconds into it on the film, level]` (film-doc clipLevels); `extracted`: a file made for the
 *   export (another than the first of a file's sounds, taken out of it), by the name its media file gets (`rec - sound
 *   2`), copied into the media folder even when the others are linked
 * @typedef {{ stage: { w: number, h: number }, duration: number, pictures: NlePicture[], sounds: NleSound[] }} NleFilm
 * @typedef {{ title: string, fps: number, audio: 'clips' | 'stems', media: 'copy' | 'link', mediaDir: string,
 *   stems?: SoundRole[], audioTracks?: 'roles' | 'source', alpha?: NleAlpha, editable?: boolean, embeddedAudio?: boolean, footage?: 'auto' | 'source' | 'render',
 *   originals?: boolean }} NlePlanOptions
 *   `originals`: footage drawn with its look also comes as itself, on a track switched off under it (with complete sources kept)
 * @typedef {'png' | 'prores4444'} NleAlpha How a picture with alpha is written, in a MOV (default ProRes 4444)
 * @typedef {{ timebase: number, ntsc: boolean, fps: number }} NleRate
 * @typedef {{ value: string, rate: NleRate }} NleTimecode
 * @typedef {{ kind: 'render', clip: string, frames: number, fullSource?: boolean, audio?: { path: string, from: number, to: number, speed: number, reverse?: boolean } }
 *   | { kind: 'copy', from: string }
 *   | { kind: 'link', from: string }
 *   | { kind: 'raster', from: string, src: string, w: number, h: number }
 *   | { kind: 'transcode', from: string, to: 'prores422hq' | NleAlpha | 'wav', segment?: { from: number, to: number, speed: number, seconds: number, reverse?: boolean } }
 *   | { kind: 'stem', role: SoundRole }} NleMediaJob
 *   How a file is made: a clip rendered, a source cloned or pointed at, a still drawn to PNG, a source converted
 *   (`segment`: only those source seconds, at that speed, `seconds` long), a mixed stem
 * @typedef {{ id: string, name: string, path: string, job: NleMediaJob, durationFrames: number,
 *   video?: { w: number, h: number, alpha: boolean, still: boolean, fps?: number }, audio?: { channels: number, sampleRate: number }, timecode?: NleTimecode,
 *   nativeRate?: NleRate }} NleFile
 * @typedef {{ id: string, name: string, fileId: string, start: number, end: number, in: number, out: number, enabled: boolean,
 *   motion?: { scale: number, center: { h: number, v: number } }, draftLook?: DraftClipLook, gain?: number, speed?: number,
 *   levels?: { when: number, value: number }[], fadeFrames?: [number, number], volumeKeys?: { when: number, value: number }[],
 *   linkGroup?: string, sourceRow?: string, rasterCrop?: {x:number,y:number,w:number,h:number} }} NleClip
 *   Sequence frames [start, end), file frames [in, out); `gain` linear; `levels` its gain's keyframes (its fades and its
 *   volume over its time), frames from the clip's first; `fadeFrames` its fades in and out, frames; `volumeKeys` its
 *   volume over its time alone (its gain times its level, no fades), keyframes as `levels` are
 * @typedef {{ name: string, enabled: boolean, clips: NleClip[], sourceTrack?: number, role?: SoundRole }} NleTrack
 *   a role's track (or a stem's) names its `role`; FCPXML maps it to its own roles and the .otio keeps it in metadata
 * @typedef {{ name: string, rate: NleRate, width: number, height: number, durationFrames: number, video: NleTrack[],
 *   audio: NleTrack[], files: NleFile[] }} NleTimeline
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
 * @returns {{ w: number, h: number } | null}
 */
export function ownSize(probed, seen, stage) {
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
const safeStem = (/** @type {string} */ name) => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'clip';
const stemOf = (/** @type {string} */ src) => (src.split(/[\\/]/).pop() ?? src).replace(/\.[^.]+$/, '');

/** Stable source-row identity, independent of file names and export formats.
 * @param {readonly NleSound[]} sounds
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
 * The timeline, planned: tracks, each clip's frames, the file each points at and how that file is made.
 * Audio clips group by role by default; `audioTracks: 'source'` retains source rows and requires their indices.
 * @param {NleFilm} film @param {NlePlanOptions} opts @returns {NleTimeline}
 */
export function planNleTimeline(film, opts) {
  const rate = nleRate(opts.fps);
  const originalFootage = opts.footage === 'source';
  const keepSources = originalFootage || opts.footage === 'auto';
  const editable = keepSources || opts.editable;
  const sourceTracks = opts.audioTracks === 'source';
  const embeddedAudio = opts.embeddedAudio && opts.audio === 'clips';
  const { stage } = film;
  /** @type {NleFile[]} */
  const files = [];
  /** @type {Map<string, NleFile>} */
  const bySource = new Map();
  const names = new Set();
  let fileSeq = 0, clipSeq = 0;
  const total = Math.max(1, toFrame(film.duration, rate));

  /* one name to a disk that takes upper and lower case, or a letter written whole or as letter and accent (macOS:
     `café` NFC and NFD), as the same: two such files would be one */
  const sameOnDisk = (/** @type {string} */ name) => name.toLowerCase().normalize('NFC');
  const mediaPath = (/** @type {string} */ stem, /** @type {string} */ ext) => {
    let name = `${safeStem(stem)}.${ext}`;
    for (let n = 2; names.has(sameOnDisk(name)); n++) name = `${safeStem(stem)} (${n}).${ext}`;
    names.add(sameOnDisk(name));
    /* the system's own separators: a draft on Windows names its files with backslashes, as 剪映 does */
    return { name, path: join(opts.mediaDir, name) };
  };
  const addFile = (/** @type {Omit<NleFile, 'id'>} */ f) => { const file = { id: `file-${++fileSeq}`, ...f }; files.push(file); return file; };
  const clipId = () => `clipitem-${++clipSeq}`;

  /** Files whose length was measured; the others grow to what is used of them (a still has no length). */
  const measured = new Set();
  /** The clip needs the file up to frame `needed`: a measured file allows a frame of rounding, no more. */
  const reach = (/** @type {NleFile} */ file, /** @type {number} */ needed) => {
    if (!measured.has(file.id) || needed - file.durationFrames <= 1) file.durationFrames = Math.max(file.durationFrames, needed);
    return Math.min(needed, file.durationFrames);
  };

  /** A source (footage, still, sound) as one file of the folder, however many clips use it. */
  const sourceFile = (/** @type {{ src: string, path: string, facts: SourceFacts | null, extracted?: string }} */ s, /** @type {'video' | 'still' | 'audio'} */ want, /** @type {number} */ minFrames) => {
    const hit = bySource.get(s.src);
    if (hit) return hit;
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
      let made;
      if (video && VIDEO_CONVERT.has(ext) && !originalFootage) made = { ...mediaPath(stem, 'mov'), job: /** @type {NleMediaJob} */ ({ kind: 'transcode', from: s.path, to: facts.alpha ? opts.alpha ?? 'prores4444' : 'prores422hq' }) };
      else if (!video && !AUDIO_COPY.has(ext)) made = { ...mediaPath(stem, 'wav'), job: /** @type {NleMediaJob} */ ({ kind: 'transcode', from: s.path, to: 'wav' }) };
      else made = original();
      const converted = made.job.kind === 'transcode';
      file = addFile({
        ...made,
        durationFrames: facts.duration ? Math.max(1, toFrame(facts.duration, rate)) : Math.max(1, minFrames),
        ...(video ? { video: { w: facts.w ?? stage.w, h: facts.h ?? stage.h, alpha: Boolean(facts.alpha), still: false, fps: facts.fps } } : {}),
        ...(audio ? { audio: converted ? { channels: audio.channels, sampleRate: 48_000 } : audio } : {}),
        ...(keepSources && video && facts.fps ? { nativeRate: nleRate(facts.fps) } : {}),
        ...(!converted && facts.timecode ? { timecode: facts.timecode } : {}),
      });
      if (facts.duration) measured.add(file.id);
    }
    bySource.set(s.src, file);
    return file;
  };

  /* ── pictures ── */
  /** @type {{ track: number, start: number, end: number, clip: NleClip, original?: boolean }[]} */
  const visual = [];
  /** Footage with its original sound, including rendered footage when the draft keeps sound in its video. */
  /** @type {Map<string, { clip: NleClip, file: NleFile, picture: NlePicture }>} */
  const footage = new Map();
  for (const p of film.pictures) {
    const span = frameSpan(p.at, p.end, rate);
    const len = span.end - span.start;
    if (len <= 0) continue;
    const link = sourceTracks && p.kind === 'video' ? { linkGroup: `footage-${p.id}` } : {};
    const bake = () => {
      const native = p.facts?.duration ?? 0;
      const full = !p.reverse && editable && !keepSources && p.kind === 'video' && native > 0;
      const frames = full ? Math.max(1, toFrame(native, rate)) : len;
      if (p.kind === 'video' && (keepSources || full)) {
        /* Keep the complete original even when the timeline uses a rendered picture. */
        sourceFile(p, 'video', toFrame(p.from, rate) + Math.round(len * p.speed));
      }
      const sound = embeddedAudio && p.kind === 'video' ? film.sounds.find((s) => s.picture === p.id && s.path === p.path
        && Math.abs(s.at - p.at) < 0.002 && Math.abs(s.from - p.from) < 0.002 && Math.abs(s.speed - p.speed) < 1e-6
        && Math.abs((s.to - s.from) / s.speed - (p.end - p.at)) < 0.002) : undefined;
      const audio = sound ? {
        path: sound.path, from: full ? 0 : sound.reverse ? Math.max(sound.from, sound.to - (frames / rate.fps) * sound.speed) : sound.from,
        to: full ? frames / rate.fps : sound.to, speed: full ? 1 : sound.speed, ...(sound.reverse ? { reverse: true } : {}),
      } : undefined;
      const file = addFile({ ...mediaPath(p.id, 'mov'), job: { kind: 'render', clip: p.id, frames, ...(full ? { fullSource: true } : {}), ...(audio ? { audio } : {}) },
        durationFrames: frames, video: { w: stage.w, h: stage.h, alpha: true, still: false },
        ...(sound ? { audio: { channels: sound.facts?.channels ?? 2, sampleRate: 48_000 } } : {}) });
      const inside = full ? toFrame(p.from, rate) : 0;
      const clip = { id: clipId(), name: p.id, fileId: file.id, ...span, in: inside,
        out: full ? Math.min(frames, inside + Math.round(len * p.speed)) : len, enabled: !p.hidden,
        ...(full && p.speed !== 1 ? { speed: p.speed } : {}), ...link };
      if (sound) footage.set(p.id, { clip, file, picture: p });
      visual.push({ track: p.track, ...span, clip });
      /* the footage itself under its drawing, editable, its sound linked to it */
      if (opts.originals && keepSources && !sound && p.kind === 'video' && !p.reverse && p.facts && p.facts.hasVideo !== false) {
        const original = sourceFile(p, 'video', toFrame(p.from, rate) + Math.round(len * p.speed));
        const inFrame = toFrame(p.from, rate);
        const out = reach(original, inFrame + Math.round(len * p.speed));
        if (out > inFrame) {
          const placement = containMotion(p.facts, stage, p.box, { fit: p.fit, position: p.position });
          /** @type {NleClip} */
          const plate = { id: clipId(), name: p.id, fileId: original.id, start: span.start, end: span.start + Math.round((out - inFrame) / p.speed), in: inFrame, out,
            enabled: !p.hidden, ...(p.speed !== 1 ? { speed: p.speed } : {}), ...link, ...(placement.kind === 'motion' ? { motion: placement.motion } : {}) };
          footage.set(p.id, { clip: plate, file: original, picture: p });
          visual.push({ track: p.track, start: plate.start, end: plate.end, clip: plate, original: true });
        }
      }
    };
    /* a clip with a look of its own (the film's CSS: a crop, round corners) is drawn as the film draws it */
    if (p.kind === 'page' || p.reverse || (p.styled && !p.draftLook) || p.faded || !p.facts || (!editable && p.kind === 'video' && Math.abs(p.speed - 1) > 1e-6)) { bake(); continue; }
    const placement = containMotion(p.facts, stage, p.draftLook && p.box ? { ...p.box, r: 0 } : p.box, { fit: p.fit, position: p.position });
    if (placement.kind === 'bake') { bake(); continue; }
    const inFrame = p.kind === 'still' ? 0 : toFrame(p.from, rate);
    const speed = editable && p.kind === 'video' ? p.speed : 1;
    const sourceLength = Math.round(len * speed);
    const file = sourceFile(p, p.kind === 'still' ? 'still' : 'video', inFrame + sourceLength);
    const out = reach(file, inFrame + sourceLength);
    if (out <= inFrame) continue;
    /** @type {NleClip} */
    const clip = {
      id: clipId(), name: p.id, fileId: file.id, start: span.start, end: span.start + Math.round((out - inFrame) / speed), in: inFrame, out, enabled: !p.hidden,
      ...(speed !== 1 ? { speed } : {}),
      ...link,
      ...(placement.kind === 'motion' ? { motion: placement.motion } : {}),
      ...(p.draftLook ? { draftLook: p.draftLook } : {}),
    };
    if (p.kind === 'video') footage.set(p.id, { clip, file, picture: p });
    visual.push({ track: p.track, start: clip.start, end: clip.end, clip });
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
        video.push({ name: `Track ${index + 1}${original ? ' original' : ''}${count > 1 ? ` (${lane + 1})` : ''}`, enabled: !original && clips.some((c) => c.enabled), clips, sourceTrack: index });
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
      ? sourceAudioGroups(film.sounds)
      : ROLE_ORDER.map((role) => ({ key: role, name: ROLE_NAME[role] }));
    /** @type {Map<string, { start: number, end: number, clip: NleClip }[]>} */
    const byGroup = new Map();
    for (const s of film.sounds) {
      const length = (s.to - s.from) / s.speed;
      if (!(length > 0)) continue;
      const span = frameSpan(s.at, s.at + length, rate);
      const len = span.end - span.start;
      if (len <= 0) continue;
      const linked = s.picture ? footage.get(s.picture) : undefined;
      const own = linked && Math.abs(s.speed - (editable ? linked.picture.speed : 1)) < 1e-6 && Math.abs(linked.picture.from - s.from) < 0.002 && Math.abs(linked.picture.at - s.at) < 0.002;
      const renderedSound = own && linked.file.job.kind === 'render' && linked.file.job.audio;
      /** @type {NleFile} */
      let file;
      let inFrame;
      const faded = Boolean(s.fade && (s.fade[0] > 0 || s.fade[1] > 0));
      const leveled = Boolean(s.levels?.length);
      const bakeSound = !renderedSound && (s.reverse || (!editable && (Math.abs(s.speed - 1) > 1e-6 || faded || leveled)));
      if (bakeSound) {
        /* another speed: an editor would play the source at its own speed, so the part played comes slowed or sped
           (its pitch kept), as the film plays it, as a WAV of its own exactly as long as its clip: the source seconds
           its frames take, as the picture of a clip at another speed is rendered. A sound that fades too: its
           keyframes then count from the file's first frame, the clip's */
        const named = `${stemOf(s.src)}${Math.abs(s.speed - 1) > 1e-6 ? ` x${round6(s.speed)}` : ''}${faded ? ' fade' : ''}${leveled ? ' volume' : ''}${s.reverse ? ' reverse' : ''}`;
        const seconds = len / rate.fps;
        const segment = s.reverse
          ? { from: Math.max(s.from, s.to - seconds * s.speed), to: s.to, reverse: true }
          : { from: s.from, to: s.from + seconds * s.speed };
        file = addFile({
          ...mediaPath(named, 'wav'), durationFrames: len,
          job: { kind: 'transcode', from: s.path, to: 'wav', segment: { ...segment, speed: s.speed, seconds } },
          audio: { channels: s.facts?.channels ?? 2, sampleRate: 48_000 },
        });
        inFrame = 0;
      } else {
        inFrame = renderedSound ? linked.clip.in : toFrame(s.from, rate);
        file = own && linked ? linked.file : sourceFile(s, 'audio', inFrame + Math.round(len * (editable ? s.speed : 1)));
      }
      if (!file.audio) continue;
      const speed = renderedSound ? linked.clip.speed ?? 1 : editable && !bakeSound ? s.speed : 1;
      const out = reach(file, inFrame + Math.round(len * speed));
      if (out <= inFrame) continue;
      /** @type {NleClip} */
      const clip = {
        id: clipId(), name: s.id, fileId: file.id, start: span.start, end: span.start + Math.round((out - inFrame) / speed), in: inFrame, out,
        ...(speed !== 1 ? { speed } : {}),
        enabled: s.enabled,
        ...(sourceTracks && s.sourceRow ? { sourceRow: s.sourceRow } : {}),
        ...(Math.abs(s.volume - 1) > 1e-6 ? { gain: round6(Math.min(3.98109, s.volume)) } : {}),
      };
      const level = Math.min(3.98109, s.volume);
      const frames = clip.end - clip.start;
      if (leveled && s.levels) {
        clip.levels = levelKeyframes(faded ? s.fade ?? null : null, s.levels, frames, level, rate);
        clip.volumeKeys = levelKeyframes(null, s.levels, frames, level, rate);
      } else if (faded && s.fade) clip.levels = fadeKeyframes(s.fade, frames, level, rate);
      if (faded && s.fade) clip.fadeFrames = fadeFrames(s.fade, frames, rate);
      if (own && linked && !sourceTracks) {
        linked.clip.linkGroup = `link-${linked.clip.id}`;
        clip.linkGroup = linked.clip.linkGroup;
      }
      if (sourceTracks && s.picture) clip.linkGroup = `footage-${s.picture}`;
      const group = sourceTracks ? `track-${s.track}` : s.role;
      const list = byGroup.get(group) ?? [];
      list.push({ start: clip.start, end: clip.end, clip });
      byGroup.set(group, list);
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
  return { name: opts.title || 'OpenFilm', rate, width: stage.w, height: stage.h, durationFrames: end, video, audio, files };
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

/**
 * A sound's gain as keyframes over its `frames`: its level `gain` times its volume over its time (`levels`, film seconds
 * into it) and its fades when given (ramps as fadeKeyframes'): at its first and last frame, at each corner of its fades,
 * at each of its volume's points and LEVEL_STEPS steps between two, a keyframe where the gain stops going straight.
 * @param {[number, number] | null} fade film seconds @param {[number, number][]} levels @param {number} frames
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
    for (let k = 1; k < LEVEL_STEPS; k++) at.add(Math.round(from + ((next[0] * rate.fps - from) * k) / LEVEL_STEPS));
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
  const duration = Math.round(file.durationFrames / rate.fps * native.fps);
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

/**
 * A marker as FCP7 writes one: `<name><comment><in>F</in><out>-1</out>` — `-1` for a point marker, which is all an
 * OpenFilm marker is — and its color in the element catalog's red/green/blue/alpha form. `frame` is on the clock the
 * holder counts in: the sequence's for a `<sequence>` marker, the file's native one for a `<clipitem>`'s. Kept in one
 * helper so a Premiere or Resolve check can switch the color to a plain name without touching placement.
 * @param {{ name: string, color: string, frame: number }} marker @param {string} pad
 */
const markerXml = (marker, pad) => {
  const c = xmemlMarkerColor(marker.color);
  return [
    `${pad}<marker>`, `${pad}  <name>${xmlEscape(marker.name)}</name>`, `${pad}  <comment></comment>`,
    `${pad}  <in>${marker.frame}</in>`, `${pad}  <out>-1</out>`,
    `${pad}  <color><red>${c.red}</red><green>${c.green}</green><blue>${c.blue}</blue><alpha>${c.alpha}</alpha></color>`,
    `${pad}</marker>`,
  ].join('\n');
};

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
 * The timeline as an xmeml v4 document. A file is written whole the first time a clip uses it and referred to after
 * (one source used three times is one source in the editor, not three); links name the other clip's track and place
 * (both from 1), so audio channels must be laid out before any clips are written. The project's markers (markers.mjs,
 * placed by nle-markers.mjs) come too: the film's own as `<marker>` on the `<sequence>`, a clip's inside its
 * `<clipitem>` — on the video clipitem, or the audio one when the clip is audio-only.
 * @param {NleTimeline} timeline @param {{ markers?: readonly import('./nle-markers.mjs').Marker[] }} [opts]
 */
export function xmemlDocument(timeline, { markers = [] } = {}) {
  const files = new Map(timeline.files.map((f) => [f.id, f]));
  const channelsOf = (/** @type {NleClip} */ clip) => files.get(clip.fileId)?.audio?.channels ?? 1;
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
  const written = new Set();
  const rate = timeline.rate;
  /* placeMarkers counts a source-backed file's frames on the plan's clock; here, as in `fileXml` and `clipitem`'s
     `<in>`/`<out>`, they are that file's own frames at its native rate */
  const placed = placeMarkers(markers, timeline);
  /** A video track's index in `plan.video`, which is where nle-markers' track fallback counts. */
  const trackIndex = new Map(timeline.video.map((t, i) => [t, i]));
  /* a clip marker belongs on the picture when the film clip shows as one (its render or its plate), and on the audio
     clipitem only when it does not; which items are pictures is known once the tracks are laid out */
  const pictureIds = new Set(timeline.video.flatMap((t) => t.clips.map((c) => c.id)));
  /** A clip's markers on the clock its `<clipitem>` counts in: file frames for source-backed media (FCP7 says a
   * clipitem's `in` is source-relative), the sequence's inside a baked file, where both clocks are the same. */
  const clipMarkers = (/** @type {NleClip} */ clip, /** @type {NleFile} */ file) => {
    const native = file.nativeRate ?? rate;
    const toNative = (/** @type {number} */ frame) => Math.round(frame / rate.fps * native.fps);
    return placed.clips.filter((m) => m.clipId === clip.id).map((m) => ({ ...m, frame: m.domain === 'source' ? m.frame : toNative(m.frame) }));
  };
  /** @type {Map<string, { clip: NleClip, media: 'video' | 'audio', track: number, index: number }[]>} */
  const groups = new Map();
  const place = (/** @type {NleTrack[]} */ tracks, /** @type {'video' | 'audio'} */ media) => tracks.forEach((t, ti) => t.clips.forEach((clip, ci) => {
    if (clip.linkGroup) groups.set(clip.linkGroup, [...(groups.get(clip.linkGroup) ?? []), { clip, media, track: ti + 1, index: ci + 1 }]);
  }));
  place(timeline.video, 'video');
  place(audioTracks.map(({ track }) => track), 'audio');

  const clipXml = (/** @type {NleClip} */ clip, /** @type {'video' | 'audio'} */ media, /** @type {string} */ pad, /** @type {AudioChannel | undefined} */ channel) => {
    const file = files.get(clip.fileId);
    if (!file) throw new Error(`clip ${clip.id} points at a missing file ${clip.fileId}`);
    /* Sequence placement uses sequence frames; original-media cuts use that file's native frame clock. */
    const native = file.nativeRate ?? rate;
    const sourceFrame = (/** @type {number} */ frame) => Math.round(frame / rate.fps * native.fps);
    const channelType = channel ? ` premiereChannelType="${channelsOf(clip) === 1 ? 'mono' : 'stereo'}"` : '';
    const lines = [
      `${pad}<clipitem id="${xmlEscape(clip.id)}"${channelType}>`, `${pad}  <name>${xmlEscape(clip.name)}</name>`,
      `${pad}  <enabled>${bool(clip.enabled)}</enabled>`, `${pad}  <duration>${sourceFrame(file.durationFrames)}</duration>`,
      rateXml(native, `${pad}  `),
      `${pad}  <start>${clip.start}</start>`, `${pad}  <end>${clip.end}</end>`, `${pad}  <in>${sourceFrame(clip.in)}</in>`, `${pad}  <out>${sourceFrame(clip.out)}</out>`,
    ];
    if (media === 'video') {
      lines.push(`${pad}  <alphatype>${file.video?.alpha ? 'straight' : 'none'}</alphatype>`, `${pad}  <pixelaspectratio>square</pixelaspectratio>`, `${pad}  <anamorphic>FALSE</anamorphic>`);
    }
    if (written.has(file.id)) lines.push(`${pad}  <file id="${xmlEscape(file.id)}"/>`);
    else { written.add(file.id); lines.push(fileXml(file, rate, `${pad}  `)); }
    /* the clip's markers right after its file, on the video clipitem or, for a sound with no picture of that id, on
       the audio one (the same marker is not written twice) */
    if (media === 'video' || !pictureIds.has(clip.name)) {
      lines.push(...clipMarkers(clip, file).map((m) => markerXml(m, `${pad}  `)));
    }
    if (media === 'audio') {
      lines.push(`${pad}  <sourcetrack>`, `${pad}    <mediatype>audio</mediatype>`, `${pad}    <trackindex>${channel?.index ?? 1}</trackindex>`, `${pad}  </sourcetrack>`);
      if (clip.gain != null || clip.levels) lines.push(levelXml(clip.gain ?? 1, `${pad}  `,
        clip.levels?.map((key) => ({ ...key, when: sourceFrame(clip.in + key.when * (clip.speed ?? 1)) }))));
    } else if (clip.motion) lines.push(motionXml(clip.motion, `${pad}  `));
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
    ...(media === 'video' ? placed.tracks.filter((m) => m.track === trackIndex.get(track)).map((m) => markerXml(m, `${pad}  `)) : []),
    `${pad}  <enabled>${bool(track.enabled)}</enabled>`, `${pad}  <locked>FALSE</locked>`, `${pad}</track>`,
  ].join('\n');

  const p = '        ';
  const exploded = audioTracks.some(({ channel }) => channel) ? ' explodedTracks="true"' : '';
  const outputs = [1, 2].map((index) => `${p}  <group><index>${index}</index><numchannels>1</numchannels><downmix>0</downmix><channel><index>${index}</index></channel></group>`);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE xmeml>', '<xmeml version="4">', `  <sequence id="sequence-1"${exploded}>`,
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
    /* the film's own markers, after </media>: where the FCP7 element catalog puts a sequence's */
    ...placed.stack.map((m) => markerXml(m, '    ')),
    '  </sequence>', '</xmeml>', '',
  ].join('\n');
}

/* ── the sources ────────────────────────────────────────────────────────── */

/**
 * One ffprobe of a source: its length, picture size, rate, sound channels, and whether its picture has alpha. What
 * can't be read is missing.
 * @param {string} path @returns {Promise<SourceFacts>}
 */
export function probeSource(path) {
  return new Promise((done) => {
    const proc = spawn('ffprobe', ['-v', 'error', '-show_entries',
      'format=duration,format_name:format_tags=timecode:stream=codec_type,width,height,avg_frame_rate,r_frame_rate,channels,sample_rate,pix_fmt:stream_tags=alpha_mode,timecode',
      '-of', 'json', path], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    let out = '';
    proc.stdout.on('data', (c) => { out += c; });
    proc.on('error', () => done({}));
    proc.on('close', () => {
      try {
        /** @type {{ format?: { duration?: string, format_name?: string, tags?: Record<string, string> }, streams?: { codec_type?: string, width?: number, height?: number, avg_frame_rate?: string, r_frame_rate?: string, channels?: number, sample_rate?: string, pix_fmt?: string, tags?: Record<string, string> }[] }} */
        const json = JSON.parse(out);
        const streams = json.streams ?? [];
        const v = streams.find((s) => s.codec_type === 'video');
        const a = streams.find((s) => s.codec_type === 'audio');
        const sounds = streams.filter((s) => s.codec_type === 'audio').length;
        const sec = Number(json.format?.duration ?? NaN);
        const still = /image|png|mjpeg|jpeg|bmp|tiff/.test(json.format?.format_name ?? '');
        const fr = (/** @type {string | undefined} */ raw) => { const [n, d] = (raw ?? '').split('/').map(Number); return n && d ? n / d : undefined; };
        const fps = fr(v?.avg_frame_rate) ?? fr(v?.r_frame_rate);
        const tagged = (/** @type {Record<string, string> | undefined} */ tags) => Object.entries(tags ?? {}).find(([key]) => key.toLowerCase() === 'timecode')?.[1];
        const timecode = sourceTimecode(tagged(v?.tags) ?? tagged(json.format?.tags)
          ?? tagged(streams.find((s) => s.codec_type === 'data' && tagged(s.tags))?.tags), fps);
        done({
          ...(v?.width ? { w: v.width } : {}),
          ...(v?.height ? { h: v.height } : {}),
          ...(Number.isFinite(sec) && sec > 0 && !still ? { duration: sec } : {}),
          ...(fps && fps < 500 && !still ? { fps } : {}),
          ...(timecode && !still ? { timecode } : {}),
          hasVideo: Boolean(v),
          hasAudio: Boolean(a),
          ...(a?.channels ? { channels: a.channels } : {}),
          ...(a?.sample_rate ? { sampleRate: Number(a.sample_rate) } : {}),
          ...(sounds > 1 ? { sounds } : {}),
          alpha: v?.tags?.alpha_mode === '1' || /^(yuva|rgba|bgra|argb|abgr|gbrap|ya)/.test(v?.pix_fmt ?? ''),
        });
      } catch {
        done({});
      }
    });
  });
}
