// @ts-check
/**
 * Edits to film.html, by clip id: the one implementation both Studio's server (which writes the file) and its editor
 * (which shows the change at once, before the server has written it) apply, so the two never disagree. Pure: no file,
 * no clock, nothing but the film's value.
 */
import { alike } from '../lib/film-diff.mjs';
import { validColorLayers, FILM_FILE, VOLUME_EASES, VOLUME_KEYS_MAX, audioRepairOf, checkAudio, clipFade, clipIdFor, clipKind, clipSpeed, clipVolumeKeys, dissolveClocks, isAudioRepair, kindOf, tidyAudio, volumeKeysWithin } from '../lib/film-doc.mjs';
import { KEYED_PROPS, animationsOf, motionName, readMotion, shiftMotion, withAnimations, writeMotion } from '../lib/clip-motion.mjs';
import { plainTrack } from './track-layout.mjs';
import { COMPOUND_PEERS, compoundFolder } from './compound.mjs';

/** @typedef {{ src: string, id: string, attrs?: Record<string, string>, [field: string]: unknown }} Clip */
/** @typedef {{ src: string, kind?: 'captions' | 'subtitles', srclang?: string, label?: string }} TrackCaptions */
/** @typedef {{ clips: Clip[], locked?: boolean, hidden?: boolean, muted?: boolean, attrs?: Record<string, string>, captions?: TrackCaptions }} Track */
/** @typedef {import('../lib/film-doc.mjs').ColorLayer} ColorLayer */
/** @typedef {{ colorLayers?: ColorLayer[], stage?: { w: number, h: number }, tracks: Track[], keyframes?: Record<string, string> }} FilmValue */
/**
 * @typedef {(
 *   | { op: 'set', clip: string, field: string, value?: unknown }
 *   | { op: 'move', clip: string, at: number, track?: number, newTrack?: number, newTrackAttrs?: Track['attrs'] }
 *   | { op: 'insert', clip?: Partial<Clip> & { src: string }, from?: string, at?: number, after?: string, track?: number | { insert: number, hidden?: boolean, muted?: boolean }, newTrack?: number, newTrackAttrs?: Track['attrs'], link?: string | null }
 *   | { op: 'remove', clip: string }
 *   | { op: 'split', clip: string, at: number, time: [number, number], restTime: [number, number], restId?: string }
 *   | { op: 'split', clip: string, left: Record<string, PropValue>, right: Record<string, PropValue>, rightId?: string, frameCut?: number }
 *   | { op: 'props', edits: PropEdit[] }
 *   | { op: 'color-layer', id: string, from: ColorLayer | null, to: ColorLayer | null, index?: number }
 *   | { op: 'stage', w: number, h: number }
 *   | { op: 'fields', clip: string, fields: Record<string, unknown> }
 *   | { op: 'track', track: number, field: 'locked' | 'hidden' | 'muted', value: boolean }
 *   | { op: 'track-layout', at: number, from: string[][], to: string[][] }
 *   | { op: 'reorder', from: number, to: number, clip?: string, below?: string, above?: string }
 *   | { op: 'captions', at: number, captions: TrackCaptions }
 *   | { op: 'uncaptions', src: string }
 *   | { op: 'keyframes', set: Record<string, string | null> }
 * )} Op
 */
/** @typedef {number | string | boolean | readonly number[] | readonly (readonly (number | string)[])[] | Record<string, unknown> | null} PropValue */
/**
 * One property of one clip, as the timeline, the inspector and the picture write it: a field of the clip (`at`,
 * `start` / `end` = its trim in source seconds, `volume`, `speed`, `box`, `overrides`, `link` = its `data-link`, `fade` = its
 * fades `[in, out]` in seconds, kept in its `overrides`, `volumeKeys` = its volume over its time, `[[second of its file,
 * level, curve to the next?], …]`, and `audio` = how its sound is changed (plugins/film/lib/clip-audio.mjs), kept there
 * too, `motion` = its keyframes by property (plugins/film/lib/clip-motion.mjs), …), a flag of
 * its track (`locked` / `hidden` / `muted`), the track it goes to (`track`: an index, or `{ insert: index }` for a
 * new track there), or the order of the tracks (`trackOrder`: `{ from, to }`). `null` removes the field.
 * @typedef {{ clip: string, prop: string, value: PropValue }} PropEdit
 */

export class EditError extends Error {
  /** @param {string} message @param {'conflict' | 'invalid'} kind */
  constructor(message, kind) {
    super(message);
    this.kind = kind;
  }
}

/** Where a clip is now: its track and its place in it. */
function find(/** @type {FilmValue} */ value, /** @type {string} */ id) {
  for (let t = 0; t < value.tracks.length; t++) {
    const c = value.tracks[t].clips.findIndex((clip) => clip.id === id);
    if (c >= 0) return { t, c, clip: value.tracks[t].clips[c] };
  }
  throw new EditError(`clip "${id}" is not in ${FILM_FILE} any more`, 'conflict');
}

/** Within a batch that has not yet moved or removed any clips, look them up once, keeping find's first match. */
function batchFind(/** @type {FilmValue} */ value, /** @type {number} */ count) {
  const index = new Map();
  if (count >= 8) value.tracks.forEach((track, t) => track.clips.forEach((clip, c) => {
    if (!index.has(clip.id)) index.set(clip.id, { t, c, clip });
  }));
  return (/** @type {string} */ id) => index.get(id) ?? find(value, id);
}

const usedIds = (/** @type {FilmValue} */ value) => value.tracks.flatMap((track) => track.clips.map((clip) => clip.id));

/** A track index the edit may write to: an existing one, or `newTrack` (a new empty track inserted at that place). */
function targetTrack(/** @type {FilmValue} */ value, /** @type {number | undefined} */ track, /** @type {number | undefined} */ newTrack, /** @type {Track['attrs']} */ attrs) {
  if (newTrack != null) {
    if (!Number.isInteger(newTrack) || newTrack < 0 || newTrack > value.tracks.length) throw new EditError(`no place ${newTrack} for a new track`, 'invalid');
    value.tracks.splice(newTrack, 0, { clips: [], ...(attrs ? { attrs: { ...attrs } } : {}) });
    return newTrack;
  }
  if (track == null) return value.tracks.length ? 0 : (value.tracks.push({ clips: [] }), 0);
  if (!Number.isInteger(track) || !value.tracks[track]) throw new EditError(`no track ${track}`, 'conflict');
  return track;
}

/** Tracks left with no clips go: a track is its clips (the agent never sees an empty one appear out of an edit). A
 * caption track has none and stays (SPEC §1 Captions). */
const dropEmptyTracks = (/** @type {FilmValue} */ value) => { value.tracks = value.tracks.filter((track) => track.clips.length || track.captions); };

/** Rearrange one run of ordinary tracks, keeping every clip and all of its fields.
 * @param {FilmValue} value @param {Extract<Op, { op: 'track-layout' }>} op
 */
function applyTrackLayout(value, { at, from, to }) {
  if (!Number.isInteger(at) || at < 0 || !Array.isArray(from) || !from.length || !Array.isArray(to) || !to.length
      || to.some((ids) => !Array.isArray(ids) || !ids.length)) throw new EditError('invalid track layout', 'invalid');
  const tracks = value.tracks.slice(at, at + from.length);
  const idsOf = (/** @type {Track} */ track) => track.clips.map((clip) => clip.id);
  if (!tracks.every(plainTrack) || JSON.stringify(tracks.map(idsOf)) !== JSON.stringify(from)) {
    throw new EditError('the tracks have changed', 'conflict');
  }
  const clips = new Map(tracks.flatMap((track) => track.clips.map((clip) => [clip.id, clip])));
  const ids = to.flat();
  if (ids.length !== clips.size || new Set(ids).size !== clips.size || ids.some((id) => !clips.has(id))) {
    throw new EditError('a track layout must keep all its clips', 'invalid');
  }
  value.tracks.splice(at, from.length, ...to.map((row) => ({ clips: row.map((id) => /** @type {Clip} */ (clips.get(id))) })));
}

/** The colors a clip is labelled with on the timeline (`data-label`; src/lib/timeline-layout.ts CLIP_LABELS, #574). */
const CLIP_LABELS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'];

/** A stage's largest side and most pixels (the editor's lib/canvas-fit.ts CANVAS_SIDE and CANVAS_AREA_MAX). */
const STAGE_SIDE_MAX = 16384;
const STAGE_AREA_MAX = 8192 * 8192;

/** Fields a person sets from Studio, by kind of clip (the rest of a clip is the agent's to write). */
const SETTABLE = new Set(['at', 'time', 'box', 'size', 'volume', 'speed', 'speedCurve', 'reverse', 'overrides', 'src']);

/**
 * `keepEmpty`: tracks the edit leaves empty stay, so more operations planned on what comes out name the tracks this
 * same edit has (an edit planned in steps: src/lib/film-now.ts).
 * @param {FilmValue} value @param {Op[]} ops @param {{ keepEmpty?: boolean }} [options]
 */
export function applyOps(value, ops, { keepEmpty = false } = {}) {
  if (!Array.isArray(ops) || !ops.length) throw new EditError('an edit needs at least one operation', 'invalid');
  /* a film that had no keyframes keeps none said when the edit leaves it none (an empty set says: take them away) */
  const hadKeyframes = value.keyframes !== undefined;
  const restored = ops.length >= 8 && ops.every((op) => op.op === 'fields') ? batchFind(value, ops.length) : null;
  for (const op of ops) {
    switch (op.op) {
      case 'set': {
        if (!SETTABLE.has(op.field)) throw new EditError(`Studio does not set "${op.field}" on a clip`, 'invalid');
        const { clip } = find(value, op.clip);
        if (op.field === 'reverse') {
          setReverse(clip, op.value);
          break;
        }
        if (op.value === undefined || op.value === null) delete clip[op.field];
        else clip[op.field] = op.value;
        break;
      }
      case 'move': {
        const from = find(value, op.clip);
        if (!(typeof op.at === 'number' && op.at >= 0)) throw new EditError('a move needs at: seconds from 0', 'invalid');
        value.tracks[from.t].clips.splice(from.c, 1);
        const t = op.track == null && op.newTrack == null ? from.t : targetTrack(value, op.track, op.newTrack, op.newTrackAttrs);
        /** @type {Clip} */
        const moved = { ...from.clip };
        const at = round(op.at);
        if (at) moved.at = at;
        else delete moved.at;
        value.tracks[t].clips.push(moved);
        sortTrack(value.tracks[t]);
        break;
      }
      case 'insert': {
        /* a new clip, or a copy of one in the film (pasting copies the clip as the file has it, every field) */
        const source = op.from != null ? cloneClip(find(value, op.from).clip) : op.clip;
        if (!source || typeof source.src !== 'string' || !clipKind(source.src)) throw new EditError('an insert needs a clip with a src Studio can play', 'invalid');
        const taken = usedIds(value);
        /* a clip put back by its id (an undo) that is back already (the agent wrote it again): nothing to put back, or
           there would be two of it */
        if (op.from == null && typeof source.id === 'string' && taken.includes(source.id) && find(value, source.id).clip.src === source.src) break;
        const id =typeof source.id === 'string' && source.id && !taken.includes(source.id) ? source.id : clipIdFor(source.src, taken);
        /** @type {Clip} */
        const clip = { ...source, id };
        // Both same-film and clipboard copies arrive without an ID. Undo restores the original ID and its partners.
        if (!source.id && (source.attrs?.[COMPOUND_PEERS] != null || compoundFolder(source.src))) {
          clip.attrs = { ...clip.attrs, [COMPOUND_PEERS]: '[]' };
        }
        /* a copy's link: a new one for copies pasted together, none for one alone (or it would move the original's) */
        if (op.link !== undefined) setField(clip, 'link', op.link);
        if (op.at != null) {
          if (!(typeof op.at === 'number' && Number.isFinite(op.at))) throw new EditError('at has to be seconds', 'invalid');
          if (round(op.at)) clip.at = round(op.at);
          else delete clip.at;
        }
        if (op.after != null) {
          /* right after that clip, on its track */
          const where = find(value, op.after);
          value.tracks[where.t].clips.splice(where.c + 1, 0, clip);
        } else if (op.track != null && typeof op.track === 'object') {
          const at = Math.max(0, Math.min(value.tracks.length, Math.trunc(op.track.insert)));
          value.tracks.splice(at, 0, { clips: [clip], ...(op.track.hidden ? { hidden: true } : {}), ...(op.track.muted ? { muted: true } : {}) });
        } else if (op.track == null && op.newTrack == null) {
          /* no track named: the last track showing the same kind of clip, else a new one at the end */
          const kind = studioKind(clip);
          const track = [...value.tracks].reverse().find((tr) => tr.clips.length && trackKind(tr) === kind);
          if (track) track.clips.push(clip);
          else value.tracks.push({ clips: [clip] });
        } else {
          const t = targetTrack(value, /** @type {number | undefined} */ (op.track), op.newTrack, op.newTrackAttrs);
          value.tracks[t].clips.push(clip);
          sortTrack(value.tracks[t]);
        }
        break;
      }
      case 'remove': {
        const { t, c } = find(value, op.clip);
        value.tracks[t].clips.splice(c, 1);
        break;
      }
      case 'split': {
        if ('left' in op) {
          /* the halves as the timeline worked them out: each is the clip (a deep copy: the halves share nothing,
             or moving one on the picture would move the other) with its own fields changed */
          const { t, c, clip } = find(value, op.clip);
          const left = /** @type {Clip} */ (structuredClone(clip));
          const right = /** @type {Clip} */ (structuredClone(clip));
          /* the right half's id: the one asked for (so the editor can select it) when it is free, else `<id>-b` */
          const asked = typeof op.rightId === 'string' && /^[A-Za-z][\w-]*$/.test(op.rightId) && !usedIds(value).includes(op.rightId)
            ? op.rightId : null;
          right.id = asked ?? mintClipId(usedIds(value), clip.id);
          /* a fade belongs to the end it is at: the left half keeps the fade in, the right one the fade out */
          splitFades(left, right);
          const frameCut = typeof op.frameCut === 'number' && Number.isFinite(op.frameCut) && op.frameCut >= 1 && op.frameCut <= 120;
          if (frameCut) {
            left.attrs = { ...left.attrs, 'data-openfilm-frame-cut': String(op.frameCut) };
            right.attrs = { ...right.attrs, 'data-openfilm-frame-cut': String(op.frameCut) };
          }
          for (const [prop, v] of Object.entries(op.left ?? {})) setField(left, prop, frameCut ? v : snapTime(prop, v));
          for (const [prop, v] of Object.entries(op.right ?? {})) setField(right, prop, frameCut ? v : snapTime(prop, v));
          splitVolumeKeys(left, right);
          splitMotion(value, clip, right);
          value.tracks[t].clips.splice(c, 1, left, right);
          break;
        }
        /* Studio works out both halves' trims (it knows the clip's length); the file only learns the two clips */
        const { t, c, clip } = find(value, op.clip);
        const [restFrom, restTo] = op.restTime ?? [];
        if (!(typeof op.at === 'number' && op.at > 0) || !(restTo > restFrom)) throw new EditError('a split needs at and both halves\' time', 'invalid');
        const rest = { ...structuredClone(clip), id: op.restId && !usedIds(value).includes(op.restId) ? op.restId : clipIdFor(clip.src, usedIds(value)), at: round(op.at), time: op.restTime };
        splitMotion(value, clip, rest);
        clip.time = op.time;
        splitFades(clip, rest);
        splitVolumeKeys(clip, rest);
        value.tracks[t].clips.splice(c + 1, 0, rest);
        break;
      }
      case 'track': {
        if (!['locked', 'hidden', 'muted'].includes(op.field)) throw new EditError(`a track has no "${op.field}"`, 'invalid');
        const track = value.tracks[op.track];
        if (!track) throw new EditError(`no track ${op.track}`, 'conflict');
        if (op.value) track[op.field] = true;
        else delete track[op.field];
        break;
      }
      case 'track-layout':
        applyTrackLayout(value, op);
        break;
      case 'captions': {
        /* a caption track put in at `at` (SPEC §1 Captions), known by its file */
        const c = op.captions;
        if (!c || typeof c.src !== 'string' || !/\.vtt$/i.test(c.src)) throw new EditError('a caption track is a WebVTT file', 'invalid');
        if (value.tracks.some((t) => t.captions?.src === c.src)) throw new EditError(`${c.src} is a caption track already`, 'conflict');
        const at = Number.isInteger(op.at) ? Math.max(0, Math.min(value.tracks.length, op.at)) : 0;
        value.tracks.splice(at, 0, { clips: [], captions: { src: c.src, kind: c.kind === 'subtitles' ? 'subtitles' : 'captions', ...(c.srclang ? { srclang: c.srclang } : {}), ...(c.label ? { label: c.label } : {}) } });
        break;
      }
      case 'uncaptions': {
        const i = value.tracks.findIndex((t) => t.captions?.src === op.src);
        if (i < 0) throw new EditError(`no caption track ${op.src}`, 'conflict');
        value.tracks.splice(i, 1);
        break;
      }
      case 'reorder': {
        /* named by clips (an undo, after the agent may have added or moved tracks): `clip` the track that holds it,
           wherever it is now; `below` / `above` the track it goes right under / over */
        const trackOf = (/** @type {string | undefined} */ id) => (id && usedIds(value).includes(id) ? value.tracks[find(value, id).t] : null);
        const from = op.clip && trackOf(op.clip) ? find(value, op.clip).t : op.from;
        const { to } = op;
        if (!value.tracks[from] || !(Number.isInteger(to) && to >= 0 && to < value.tracks.length)) throw new EditError('no such tracks to reorder', 'conflict');
        const under = trackOf(op.below);
        const over = trackOf(op.above);
        const [track] = value.tracks.splice(from, 1);
        const at = under && under !== track ? value.tracks.indexOf(under) + 1 : over && over !== track ? value.tracks.indexOf(over) : to;
        value.tracks.splice(at, 0, track);
        break;
      }
      case 'props':
        applyProps(value, op.edits);
        break;
      case 'fields': {
        /* a clip's fields exactly as given (null removes one): what undo writes back, unrounded and unnormalised */
        const { clip } = restored ? restored(op.clip) : find(value, op.clip);
        for (const [key, v] of Object.entries(op.fields ?? {})) {
          if (key === 'id') continue;
          if (v === null || v === undefined) delete (/** @type {Record<string, unknown>} */ (clip))[key];
          else (/** @type {Record<string, unknown>} */ (clip))[key] = v;
        }
        break;
      }
      case 'keyframes': {
        /* the film's @keyframes by name (a clip's own, Studio's, are `<clip id>--<property>`: plugins/film/lib/clip-motion.mjs) */
        const set = op.set && typeof op.set === 'object' ? Object.entries(op.set) : [];
        if (!set.length || set.some(([n, b]) => !/^-?[A-Za-z_][\w-]*$/.test(n) || (b !== null && typeof b !== 'string'))) throw new EditError('keyframes are set by name, each its body or null', 'invalid');
        const kf = { ...value.keyframes };
        for (const [name, body] of set) { if (body === null) delete kf[name]; else kf[name] = body; }
        value.keyframes = kf;
        break;
      }
      case 'color-layer': {
        const layers = [...(value.colorLayers ?? [])];
        const at = layers.findIndex((layer) => layer.id === op.id);
        if (!alike(layers[at] ?? null, op.from)) throw new EditError('the color layer changed meanwhile', 'conflict');
        if (op.to === null) {
          if (at < 0) throw new EditError('no such color layer', 'invalid');
          layers.splice(at, 1);
        } else {
          if (!op.to || op.to.id !== op.id || !validColorLayers([op.to])) throw new EditError('invalid color layer', 'invalid');
          if (at >= 0) layers[at] = structuredClone(op.to);
          else layers.splice(op.index ?? layers.length, 0, structuredClone(op.to));
        }
        if (layers.length) value.colorLayers = layers; else delete value.colorLayers;
        break;
      }
      case 'stage': {
        /* the canvas's size (a new film's shape, picked before anything is placed on it): a side up to 16384, for a wall
           of screens (10800 × 1080), and no more pixels than an 8192 square's (the editor's lib/canvas-fit.ts) */
        if (!(Number.isInteger(op.w) && Number.isInteger(op.h) && op.w > 0 && op.h > 0 && op.w <= STAGE_SIDE_MAX && op.h <= STAGE_SIDE_MAX && op.w * op.h <= STAGE_AREA_MAX)) {
          throw new EditError(`a stage is whole pixels, a side up to ${STAGE_SIDE_MAX} and no more than ${STAGE_AREA_MAX} in all (8192 × 8192)`, 'invalid');
        }
        value.stage = { ...value.stage, w: op.w, h: op.h };
        break;
      }
      default:
        throw new EditError(`unknown operation ${/** @type {{ op?: string }} */ (op).op}`, 'invalid');
    }
  }
  /* Organizing tracks keeps every clip's fields and any tracks outside the rearranged runs. */
  if (ops.every((op) => op.op === 'track-layout' || op.op === 'color-layer')) return value;
  /* After the whole edit, so every operation in it names tracks as the ones before it left them. */
  if (!keepEmpty) dropEmptyTracks(value);
  /* A repair belongs to just one recording and stream. Replacing either drops the old binding. */
  for (const track of value.tracks) for (const clip of track.clips) {
    if (Array.isArray(clip.overrides) && clip.overrides.some(o => o?.audioRepair) && !audioRepairOf(clip)) {
      setField(clip, 'audioRepair', null);
    }
  }
  fitFades(value);
  fitClipLengths(value);
  ownMotion(value);
  if (!hadKeyframes && value.keyframes && !Object.keys(value.keyframes).length) delete value.keyframes;
  return value;
}

/** A clip cut in two: its fade in stays with the left half, its fade out goes with the right. */
function splitFades(/** @type {Clip} */ left, /** @type {Clip} */ right) {
  const fade = clipFade(/** @type {{ overrides?: unknown[] }} */ (left));
  if (!fade) return;
  setField(left, 'fade', [fade[0], 0]);
  setField(right, 'fade', [0, fade[1]]);
}

/**
 * A clip cut in two: each half keeps the points of its volume over its time that are in the part of the file it plays,
 * and a point where it is cut when the line goes on past it, so the volume at the cut stays as it was on both sides
 * (where the line curves there, the point outside that the curve goes to or from instead: no curve of its own fits a
 * part of another).
 */
function splitVolumeKeys(/** @type {Clip} */ left, /** @type {Clip} */ right) {
  const keys = clipVolumeKeys(/** @type {{ overrides?: unknown[] }} */ (left));
  if (!keys) return;
  for (const half of [left, right]) setField(half, 'volumeKeys', /** @type {PropValue} */ (volumeKeysWithin(keys, /** @type {unknown} */ (half.time))));
}

/**
 * Fades longer together than their clip (it was trimmed shorter) shortened alike to fit, so the film stays one the
 * format reads (in + out within the clip's length). Only a length the file says can be checked: `#t=start,end`, each
 * read as written or to the millisecond (film-doc readClip): the shorter of the two.
 */
export function fitFades(/** @type {FilmValue} */ value) {
  for (const track of value.tracks) {
    for (const clip of track.clips) {
      const fade = clipFade(/** @type {{ overrides?: unknown[] }} */ (clip));
      const time = /** @type {unknown} */ (clip.time);
      if (!fade || !Array.isArray(time) || time.length !== 2) continue;
      const [from, to] = [Number(time[0]), Number(time[1])];
      const length = (Math.min(to, round(to)) - Math.max(from, round(from))) / clipSpeed(/** @type {{ src: string }} */ (clip));
      if (!(fade[0] + fade[1] > length + 1e-9)) continue;
      const k = Math.max(0, length) / (fade[0] + fade[1]);
      const down = (/** @type {number} */ v) => Math.floor(v * k * 1000) / 1000;
      setField(clip, 'fade', [down(fade[0]), down(fade[1])]);
    }
  }
}

/** The component property that is when its clip ends in the page's own time, kept by Studio: a page times its way out by it. */
export const CLIP_LENGTH = '--clip-length';

/**
 * A page that offers its clip's length as a property (a `var` named CLIP_LENGTH in its `data-props`) told it, in
 * seconds, as its `:root` override: after every edit, so an insert, a trim or a split leaves it right. A page does
 * not know how long its clip plays (only `t`); this is how one that ends with a motion (words going out) times it.
 */
/**
 * The right half of a clip cut in two moves as the clip did from the cut on: its keyframes (plugins/film/lib/clip-motion.mjs) are
 * the clip's, moved back by how far into it the cut is, under its own name.
 */
function splitMotion(/** @type {FilmValue} */ value, /** @type {Clip} */ clip, /** @type {Clip} */ right) {
  const motion = readMotion(/** @type {{ id: string, style?: string }} */ (clip), value.keyframes);
  if (!Object.keys(motion).length) return;
  const own = new Set(KEYED_PROPS.map((p) => motionName(clip.id, p)));
  const style = withAnimations(/** @type {string | undefined} */ (right.style), animationsOf(/** @type {string | undefined} */ (right.style)).filter((e) => !own.has(e.split(/\s+/)[0])));
  const shifted = shiftMotion(motion, -(Number(right.at ?? 0) - Number(clip.at ?? 0)));
  const written = writeMotion({ id: right.id, style }, shifted);
  if (written.style) right.style = written.style; else delete right.style;
  value.keyframes = { ...value.keyframes };
  for (const [n, b] of Object.entries(written.keyframes)) if (b != null) value.keyframes[n] = b;
}

/**
 * Each clip's keyframes are its own: a copy of a clip (pasted, duplicated) gets copies of them under its own name, so
 * changing one never changes the other; Studio's keyframes no clip moves by any more go.
 */
function ownMotion(/** @type {FilmValue} */ value) {
  if (!value.keyframes) return;
  /* a clip's own: its properties', and its mask's (studio/ui lib/mask-motion: a stop a frame) */
  const own = new RegExp(`^(.+)--(${[...KEYED_PROPS, 'mask'].join('|')})$`);
  const used = new Set();
  for (const clip of value.tracks.flatMap((t) => t.clips)) {
    const entries = animationsOf(/** @type {string | undefined} */ (clip.style));
    let changed = false;
    const next = entries.map((e) => {
      const [name, ...rest] = e.split(/\s+/);
      const m = own.exec(name);
      if (!m || m[1] === clip.id || value.keyframes?.[name] == null) { used.add(name); return e; }
      const mine = `${clip.id}--${m[2]}`;
      /** @type {Record<string, string>} */ (value.keyframes)[mine] ??= /** @type {Record<string, string>} */ (value.keyframes)[name];
      used.add(mine);
      changed = true;
      return [mine, ...rest].join(' ');
    });
    if (changed) clip.style = withAnimations(/** @type {string | undefined} */ (clip.style), next);
    /* its page's elements' keyframes (`<clip id>--<element>--<property>`, an override's animation): its own too */
    const overrides = /** @type {{ at?: string, style?: Record<string, unknown> }[] | undefined} */ (clip.overrides);
    if (!Array.isArray(overrides)) continue;
    let tweaked = false;
    /* its elements' words animated part by part play a preset (`motion-text-…`): it stays while they do */
    for (const o of overrides) {
      const split = /** @type {{ split?: { animation?: unknown } }} */ (o)?.split;
      if (typeof split?.animation === 'string') for (const e of split.animation.split(',')) used.add(e.trim().split(/\s+/)[0]);
    }
    const list = overrides.map((o) => {
      const anim = o?.at !== undefined ? o.style?.animation : undefined;
      if (typeof anim !== 'string') return o;
      const entries = anim.split(',').map((e) => {
        const [name, ...rest] = e.trim().split(/\s+/);
        const m = new RegExp(`^(.+)--(e[0-9a-z]+--(?:${[...KEYED_PROPS, 'mask'].join('|')}))$`).exec(name);
        if (!m || m[1] === clip.id || value.keyframes?.[name] == null) { used.add(name); return e.trim(); }
        const mine = `${clip.id}--${m[2]}`;
        /** @type {Record<string, string>} */ (value.keyframes)[mine] ??= /** @type {Record<string, string>} */ (value.keyframes)[name];
        used.add(mine);
        tweaked = true;
        return [mine, ...rest].join(' ');
      });
      return { ...o, style: { ...o.style, animation: entries.join(', ') } };
    });
    if (tweaked) setField(clip, 'overrides', /** @type {PropValue} */ (/** @type {unknown} */ (list)));
  }
  /* Studio's own (a clip's keyframes, the library's presets) go when nothing moves by them */
  for (const name of Object.keys(value.keyframes)) if ((own.test(name) || /^motion-(in|out|loop|text)-/.test(name)) && !used.has(name)) delete value.keyframes[name];
}

function fitClipLengths(/** @type {FilmValue} */ value) {
  let clocks;
  for (const track of value.tracks) {
    for (const clip of track.clips) {
      const raw = /** @type {{ attrs?: Record<string, string>, overrides?: Record<string, unknown>[], time?: unknown }} */ (clip);
      const time = raw.time;
      if (!Array.isArray(time) || time.length !== 2 || !raw.attrs?.['data-props']?.includes(CLIP_LENGTH)) continue;
      let props;
      try { props = JSON.parse(raw.attrs['data-props']); } catch { continue; }
      if (!Array.isArray(props) || !props.some((p) => p?.type === 'var' && p.var === CLIP_LENGTH)) continue;
      /* when its clip ends in the page's own time (its #t= end): the page counts from its own 0, so a clip split or
         trimmed at its head still goes out at its end */
      clocks ??= dissolveClocks(value.tracks);
      const length = `${round(clocks.get(clip.id)?.pageEnd ?? Number(time[1]))}s`;
      const list = Array.isArray(raw.overrides) ? raw.overrides.map((o) => ({ ...o })) : [];
      const root = list.find((o) => o?.at === ':root' && o.n === undefined);
      const style = /** @type {Record<string, string>} */ ({ ...(/** @type {{ style?: Record<string, string> }} */ (root ?? {}).style ?? {}) });
      if (style[CLIP_LENGTH] === length) continue;
      style[CLIP_LENGTH] = length;
      if (root) root.style = style;
      else list.push({ at: ':root', style });
      setField(clip, 'overrides', /** @type {PropValue} */ (/** @type {unknown} */ (list)));
    }
  }
}

/* seconds as a person would write them: no float noise from a drag (0.30000000000000004) */
const round = (/** @type {number} */ s) => Math.round(s * 1000) / 1000;
/* a track's clips in the order they play, so the file reads like the timeline */
const sortTrack = (/** @type {Track} */ track) => track.clips.sort((a, b) => Number(a.at ?? 0) - Number(b.at ?? 0));

/* ── The timeline's, the inspector's and the picture's edits: one batch of clip properties ── */

/** Props that are not fields of the clip: they act on its track, or move it to another. */
const TRACK_FLAGS = new Set(['locked', 'hidden', 'muted']);
const TIME_PROPS = new Set(['at', 'start', 'end']);

/** A moment from a drag carries float noise: written to the millisecond. */
function snapTime(/** @type {string} */ prop, /** @type {PropValue} */ v) {
  if (typeof v !== 'number' || !TIME_PROPS.has(prop)) return v;
  if (!Number.isFinite(v)) throw new EditError(`${prop} is not a finite number`, 'invalid');
  return round(v);
}

/**
 * A volume over time as film.html keeps it: points `[second of its file, level]` in order of time, each time to the
 * millisecond (the later of two at one millisecond kept), each level to a ten-thousandth, and the curve of a point's
 * stretch to the next as a third when it has one (`"ease-in"`, `"ease-out"`, `"ease-in-out"`; linear is none);
 * undefined for none.
 * @param {PropValue} v @returns {([number, number] | [number, number, string])[] | undefined}
 */
function volumeKeysValue(v) {
  if (v === null) return undefined;
  const number = (/** @type {unknown} */ x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
  if (!Array.isArray(v) || v.length > VOLUME_KEYS_MAX
    || !v.every((p) => Array.isArray(p) && number(p[0]) && number(p[1]) && (p.length === 2 || (p.length === 3 && VOLUME_EASES.includes(/** @type {never} */ (p[2])))))) {
    throw new EditError(`volumeKeys has to be [[second of its file, level], …]: at most ${VOLUME_KEYS_MAX} points, seconds and levels 0 or more, a point's curve to the next as a third when it has one (${VOLUME_EASES.filter((e) => e !== 'linear').map((e) => `"${e}"`).join(', ')})`, 'invalid');
  }
  /** @type {Map<number, [number, string?]>} */
  const at = new Map();
  for (const p of /** @type {[number, number, string?][]} */ (/** @type {unknown} */ (v))) at.set(round(p[0]), [Math.round(p[1] * 1e4) / 1e4, p[2]]);
  const keys = [...at].sort((a, b) => a[0] - b[0])
    .map(([s, [level, ease]]) => /** @type {[number, number] | [number, number, string]} */ (ease && ease !== 'linear' ? [s, level, ease] : [s, level]));
  return keys.length ? keys : undefined;
}

/** How a clip's sound is changed as film.html keeps it (clip-audio.mjs), what changes nothing left out; undefined for none. @param {PropValue} v */
function audioValue(v) {
  if (v === null || (typeof v === 'object' && !Object.keys(v).length)) return undefined;
  const problems = /** @type {string[]} */ ([]);
  checkAudio(v, '', problems);
  if (problems.length) throw new EditError(problems.join(' '), 'invalid');
  return tidyAudio(/** @type {import('../lib/clip-audio.mjs').ClipAudio} */ (v)) ?? undefined;
}

/** One field of a clip, as film.html writes it (defaults are not written). */
function setField(/** @type {Clip} */ clip, /** @type {string} */ prop, /** @type {PropValue} */ v) {
  const raw = /** @type {Record<string, unknown>} */ (clip);
  if (prop === 'track' || prop === 'trackOrder' || TRACK_FLAGS.has(prop) || prop === 'id' || prop === 'src' && typeof v !== 'string') return;
  if (prop === 'start' || prop === 'end') {
    /* the trim, in the source's own seconds: `time` [start, end]; start 0 and no end is the default */
    const time = Array.isArray(raw.time) ? /** @type {number[]} */ (raw.time) : [];
    let start = time[0] ?? 0;
    /** @type {number | undefined} */
    let end = time.length === 2 ? time[1] : undefined;
    if (prop === 'start') start = v === null ? 0 : Number(v);
    else end = v === null ? undefined : Number(v);
    if (!(start > 0) && end == null) delete raw.time;
    else raw.time = end == null ? [start] : [start, end];
    return;
  }
  if (prop === 'volume' || prop === 'speed') {
    if (v === null || v === 1) delete raw[prop];
    else raw[prop] = v;
    return;
  }
  if (prop === 'reverse') {
    setReverse(clip, v);
    return;
  }
  if (prop === 'gainDb') {
    if (v === null) delete raw.volume;
    else if (typeof v === 'number') {
      const volume = Math.round(10 ** (v / 20) * 1000) / 1000;
      if (volume === 1) delete raw.volume;
      else raw.volume = volume;
    }
    return;
  }
  if (prop === 'at') {
    if (v === null || v === 0) delete raw.at;
    else raw.at = v;
    return;
  }
  if (prop === 'fade' || prop === 'volumeKeys' || prop === 'audio' || prop === 'voiceClean' || prop === 'audioRepair') {
    /* the clip's own entry of its overrides (the one without `at`): first, and gone when it holds nothing. It keeps
       the clip's fades, its volume over its time and how its sound is changed, each written apart */
    const all = Array.isArray(raw.overrides) ? /** @type {Record<string, unknown>[]} */ (raw.overrides) : [];
    const was = all.find((o) => o && typeof o === 'object' && o.at === undefined);
    const list = all.filter((o) => o?.at !== undefined);
    let fade = /** @type {unknown} */ (was?.fade);
    let volume = /** @type {unknown} */ (was?.volume);
    let voiceClean = was?.voiceClean;
    let audioRepair = was?.audioRepair;
    let audio = /** @type {unknown} */ (was?.audio);
    if (prop === 'audio') audio = audioValue(v);
    else if (prop === 'fade') {
      if (v !== null && !(Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0))) {
        throw new EditError('fade has to be [in, out]: seconds, 0 or more', 'invalid');
      }
      const next = v === null ? null : [round(/** @type {number[]} */ (v)[0]), round(/** @type {number[]} */ (v)[1])];
      fade = next && (next[0] > 0 || next[1] > 0) ? next : undefined;
    } else if (prop === 'voiceClean') {
      if (v !== null && !(typeof v === 'number' && v >= 0 && v <= 1)) throw new EditError('voiceClean must be between 0 and 1', 'invalid');
      voiceClean = v || undefined;
    } else if (prop === 'audioRepair') {
      if (v !== null && (!isAudioRepair(v) || !['sound', 'video'].includes(kindOf(clip) ?? ''))) {
        throw new EditError('audioRepair needs a project WAV tied to a sound or video clip', 'invalid');
      }
      if (v && (v.source !== clip.src || v.stream !== (clip.stream ?? 1))) {
        throw new EditError('The audio source changed before the repair finished.', 'conflict');
      }
      audioRepair = v ?? undefined;
    } else volume = volumeKeysValue(v);
    const own = { ...(fade !== undefined ? { fade } : {}), ...(volume !== undefined ? { volume } : {}), ...(audio !== undefined ? { audio } : {}), ...(voiceClean ? { voiceClean } : {}), ...(audioRepair ? { audioRepair } : {}) };
    if (Object.keys(own).length) list.unshift(own);
    if (list.length) raw.overrides = list;
    else delete raw.overrides;
    return;
  }
  if (prop === 'link' || prop === 'props' || prop === 'name' || prop === 'label') {
    /* Studio's own attributes, which the film keeps and gives no meaning (SPEC §1): linked clips (a video and the sound
       taken off it) share a `data-link`; a page clip's component properties are its `data-props` (a JSON list); the
       name the person gave a clip on the timeline (its file's, until then) is its `data-name`; the color they marked it
       with there is its `data-label`, one of CLIP_LABELS */
    if (prop === 'label' && v !== null && !CLIP_LABELS.includes(/** @type {string} */ (v))) {
      throw new EditError(`a clip's label is one of ${CLIP_LABELS.join(', ')}, or null for none`, 'invalid');
    }
    const name = prop === 'link' ? 'data-link' : prop === 'props' ? 'data-props' : prop === 'name' ? 'data-name' : 'data-label';
    const attrs = /** @type {Record<string, string>} */ ({ ...(/** @type {Record<string, string> | undefined} */ (raw.attrs) ?? {}) });
    if (typeof v === 'string' && v) attrs[name] = v;
    else delete attrs[name];
    if (Object.keys(attrs).length) raw.attrs = attrs;
    else delete raw.attrs;
    return;
  }
  if (v === null) { delete raw[prop]; return; }
  raw[prop] = v;
}

/** Reverse is a playback mode of moving footage. Its absence is the default. */
function setReverse(/** @type {Clip} */ clip, /** @type {unknown} */ value) {
  if (value == null || value === false) {
    delete clip.reverse;
    return;
  }
  if (value !== true || clipKind(clip.src) !== 'video') {
    throw new EditError('reverse is available on video clips', 'invalid');
  }
  clip.reverse = true;
}

/**
 * A batch, in this order: fields first, then track flags, then moves to other tracks, then the tracks' order.
 * Moves are planned against the clips and tracks themselves (not their places), then made all at once: moving one
 * clip shifts the places of the next, and a track may both lose a clip and take one in the same batch.
 */
function applyProps(/** @type {FilmValue} */ value, /** @type {PropEdit[]} */ edits) {
  if (!Array.isArray(edits) || !edits.length) throw new EditError('props needs edits', 'invalid');
  const locate = batchFind(value, edits.length);
  const fields = edits.filter((e) => e.prop !== 'track' && e.prop !== 'trackOrder' && !TRACK_FLAGS.has(e.prop));
  /** the tracks whose clips moved in time or took a clip: put back in the order they play */
  const resort = new Set(/** @type {Track[]} */ ([]));
  for (const e of fields) {
    const at = locate(e.clip);
    /* its keyframes (plugins/film/lib/clip-motion.mjs), each property's at seconds of the clip: written as its animations and the
       film's @keyframes of its name */
    if (e.prop === 'motion') {
      const written = writeMotion(/** @type {{ id: string, style?: string }} */ (at.clip), /** @type {import('../lib/clip-motion.mjs').Motion} */ (e.value ?? {}));
      if (written.style) at.clip.style = written.style; else delete at.clip.style;
      const kf = { ...value.keyframes };
      for (const [n, body] of Object.entries(written.keyframes)) { if (body == null) delete kf[n]; else kf[n] = body; }
      value.keyframes = kf;
      continue;
    }
    setField(at.clip, e.prop, snapTime(e.prop, e.value));
    if (e.prop === 'at') resort.add(value.tracks[at.t]);
  }
  for (const e of edits.filter((x) => TRACK_FLAGS.has(x.prop))) {
    const track = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (value.tracks[locate(e.clip).t]));
    if (e.value === true) track[e.prop] = true;
    else delete track[e.prop];
  }
  /** @type {{ clip: Clip, from: Track, to?: Track, before?: Track, insert: boolean }[]} */
  const plan = [];
  for (const e of edits.filter((x) => x.prop === 'track')) {
    const { t, clip } = locate(e.clip);
    const dest = e.value;
    const insertAt = dest && typeof dest === 'object' && !Array.isArray(dest) && typeof (/** @type {{ insert?: unknown }} */ (dest)).insert === 'number'
      ? /** @type {number} */ ((/** @type {{ insert: number }} */ (dest)).insert) : null;
    const destIndex = typeof dest === 'number' ? dest : null;
    if (insertAt == null && destIndex == null) throw new EditError('track has to be the index of a track, or { insert: index } for a new one', 'invalid');
    const from = value.tracks[t];
    if (insertAt == null) {
      if (destIndex === t) continue;
      const to = value.tracks[/** @type {number} */ (destIndex)];
      if (!to) throw new EditError(`no track ${destIndex}`, 'conflict');
      plan.push({ clip, from, to, insert: false });
    } else {
      plan.push({ clip, from, insert: true, ...(value.tracks[insertAt] ? { before: value.tracks[insertAt] } : {}) });
    }
  }
  for (const step of plan) {
    const at = step.from.clips.indexOf(step.clip);
    if (at >= 0) step.from.clips.splice(at, 1);
  }
  for (const step of plan) if (step.to) { step.to.clips.push(step.clip); resort.add(step.to); }
  for (const step of plan) {
    if (!step.insert) continue;
    const before = step.before ? value.tracks.indexOf(step.before) : -1;
    value.tracks.splice(before >= 0 ? before : value.tracks.length, 0, { clips: [step.clip] });
  }
  for (const track of resort) sortTrack(track);
  for (const e of edits.filter((x) => x.prop === 'trackOrder')) {
    const dest = /** @type {{ from?: unknown, to?: unknown } | null} */ (e.value && typeof e.value === 'object' && !Array.isArray(e.value) ? e.value : null);
    const from = dest?.from;
    const to = dest?.to;
    if (typeof from !== 'number' || typeof to !== 'number' || !Number.isInteger(from) || !Number.isInteger(to)) throw new EditError('trackOrder has to be { from, to }', 'invalid');
    if (!value.tracks[from]) throw new EditError(`no track ${from}`, 'conflict');
    if (from === to) continue;
    const [taken] = value.tracks.splice(from, 1);
    value.tracks.splice(Math.max(0, Math.min(value.tracks.length, to)), 0, taken);
  }
}

/** A copy of a clip to paste: every field but its identity. */
function cloneClip(/** @type {Clip} */ clip) {
  const out = /** @type {Clip} */ (structuredClone(clip));
  delete (/** @type {Record<string, unknown>} */ (out)).id;
  return out;
}

/** The id for the right half of a split: `<id>-b`, then `<id>-b-2`… */
function mintClipId(/** @type {string[]} */ used, /** @type {string | undefined} */ base) {
  const taken = new Set(used);
  const stem = base && /^[A-Za-z][\w-]*$/.test(base) ? `${base}-b` : 'clip';
  if (!taken.has(stem)) return stem;
  let n = 2;
  while (taken.has(`${stem}-${n}`)) n++;
  return `${stem}-${n}`;
}

/** Studio's kind of a clip (mg, video, audio) and of a track (from what is on it). */
export const studioKind = (/** @type {Clip} */ clip) => { const k = kindOf(clip); return k === 'page' ? 'mg' : k === 'sound' ? 'audio' : 'video'; };
export const trackKind = (/** @type {Track} */ track) => { const kinds = new Set(track.clips.map((c) => studioKind(c))); return kinds.size === 1 ? [...kinds][0] : 'video'; };
