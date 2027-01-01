// @ts-check
/**
 * Where a project's markers (`.openfilm/markers.json`, markers.mjs) land in an export's timeline: the plan says which
 * clips and files there are, this says at which frame each marker sits on them. `otio.mjs` (Kdenlive and the other OTIO
 * tools) and `xmemlDocument` in `nle.mjs` (Premiere Pro, DaVinci Resolve) use the same sequence-marker clock; only OTIO also places clip markers here; `fcpxml.mjs`
 * and `jianying.mjs` deliberately do not yet — an FCP7 `<marker>` and an OTIO `Marker` agree on the placement, the two
 * other formats have no shape settled for a clip marker.
 *
 * A marker is `{ id, t, clip?, name?, color }`: `t` in film seconds, or with `clip` (a clip's id) in **seconds of that
 * clip's file** — which clock it is depends on the file the plan put the clip on:
 *   · a source-backed file (`link`, `copy`, a whole-file `transcode`, a stem): `domain: 'source'`, its frames counted
 *     on the plan's clock — the one the clip's `in`/`out` are counted in — which a writer whose file has a rate of its
 *     own (`file.nativeRate`) turns into that file's frames, as `fileXml` and xmeml's `sourceFrame` do;
 *   · a baked file (a `render`, a `raster`, a processed WAV or a `transcode` cut to a `segment`, where `clip.in` is 0 and the file's
 *     frames are sequence frames): `domain: 'sequence'`, its frames from the clip's first, along the baked timing.
 * One marker lands on every instance of its clip: a rendered picture plus the `… original` plate under it, and every
 * piece a thinned draft page was split into. A marker whose clip is in the plan but lies outside the part of the file
 * the clip uses (its handle was trimmed away) has no honest place on the clip, so it goes to the track that holds it,
 * at the sequence frame it would have had; a marker naming a clip the plan does not have is dropped and counted —
 * there is no position to invent for it.
 */
import { filmSecondOf } from '../lib/film-doc.mjs';
import { curveClock } from '../lib/speed-curve.mjs';

/**
 * @typedef {import('../markers.mjs').Marker} Marker
 * @typedef {import('./nle.mjs').NleTimeline} NleTimeline
 * @typedef {import('./nle.mjs').NleRate} NleRate
 * @typedef {import('./nle.mjs').NleClip} NleClip
 * @typedef {import('./nle.mjs').NleFile} NleFile
 * @typedef {{ id: string, name: string, color: string, frame: number }} StackMarker sequence frames
 * @typedef {{ id: string, name: string, color: string, clipId: string, frame: number, nativeFrame?: number, domain: 'source' | 'sequence' }} ClipMarker
 *   `source`: the plan's frames of the file's used range — what its `clip.in`/`out` are counted in; `sequence`: the
 *   sequence's, from the clip's first frame
 * @typedef {{ id: string, name: string, color: string, track: number, frame: number }} TrackMarker
 *   sequence frames, on `track` of `[...plan.video, ...plan.audio]` (the order a writer walks its tracks)
 * @typedef {{ stack: StackMarker[], clips: ClipMarker[], tracks: TrackMarker[], dropped: number }} PlacedMarkers
 */

/** The six colors Studio's markers come in. */
const COLORS = ['blue', 'green', 'yellow', 'orange', 'red', 'purple'];

/** RGB for each, the same values OTIO's schema names and xmeml's `<color>` element takes. */
export const markerColorRgb = Object.freeze({
  blue: [0, 0, 255], green: [0, 255, 0], yellow: [255, 255, 0],
  orange: [255, 128, 0], red: [255, 0, 0], purple: [128, 0, 255],
});

/** A marker's color as OTIO names it. @param {string} color */
export const otioMarkerColor = (color) => COLORS.includes(color) ? color[0].toUpperCase() + color.slice(1) : 'Blue';

/** A marker's color as xmeml writes it: FCP7's red/green/blue/alpha, full alpha. @param {string} color */
export const xmemlMarkerColor = (color) => {
  const [red, green, blue] = markerColorRgb[/** @type {keyof typeof markerColorRgb} */ (COLORS.includes(color) ? color : 'blue')] ?? markerColorRgb.blue;
  return { red, green, blue, alpha: 255 };
};

/**
 * Which files a marker's seconds are file seconds of (`domain: 'source'`) and which hold sequence frames inside them
 * (`domain: 'sequence'`). A `transcode` cut to a segment is baked: its frames start at the clip's first frame.
 * @param {NleFile} file @returns {'source' | 'sequence'}
 */
const clockOf = (file) => (['link', 'copy', 'remux', 'stem'].includes(file.job.kind)
  || (file.job.kind === 'transcode' && !file.job.segment) ? 'source' : 'sequence');

/** Where a marker's clip-file seconds land on one clip, and which clock they are on. A source-backed file counts the
 * sequence's frames — what its clip's `in`/`out` are counted in; a writer whose file has a rate of its own converts
 * them, as `fileXml` does (`nle.mjs`, otio.mjs). A baked sound plays its WAV at 1× from zero. Its original
 * timing tells us whether the marked second is heard and where, before either edge is rounded to a frame.
 * @param {Marker} marker @param {NleClip} clip @param {NleFile} file @param {NleRate} rate */
const onClip = (marker, clip, file, rate) => {
  const timing = clip.bakedFrom ?? (file.job.kind === 'transcode' ? file.job.segment : undefined);
  if (timing) {
    const { from, to, speed, curve, reverse } = timing;
    const clock = curve ? curveClock(curve, from, to, speed) : undefined;
    const local = filmSecondOf({ from, to, speed, clock }, marker.t, reverse);
    // Like clipMarkerMs and film markers, allow half a millisecond on the film clock, plus floating-point error.
    const epsilon = 0.0005 + 1e-10;
    if (local < -epsilon || local > (to - from) / speed + epsilon) return null;
    const frame = Math.max(0, Math.min(clip.out, Math.round(local * rate.fps)));
    return { frame, domain: /** @type {const} */ ('sequence') };
  }
  const domain = clockOf(file);
  const speed = domain === 'source' ? 1 : clip.speed ?? 1;
  return { frame: Math.round(marker.t * rate.fps / speed), domain };
};

/** Timeline guides use the sequence's own frame clock, including in nested sequences.
 * @param {readonly Marker[]} markers @param {NleTimeline} plan @param {NleRate} [rate] @returns {StackMarker[]} */
export function sequenceMarkers(markers, plan, rate = plan.rate) {
  return markers.filter((marker) => !marker.clip).map((marker) => ({
    id: marker.id, name: marker.name || marker.id, color: marker.color,
    frame: Math.max(0, Math.min(plan.durationFrames, Math.round(marker.t * rate.fps))),
  }));
}

/**
 * The markers as the plan can carry them: on the sequence, on each clip that shows its clip, or on a track when the
 * marker fell in a handle the export trimmed away. `dropped` counts those naming no clip of the plan.
 * @param {readonly Marker[]} markers @param {NleTimeline} plan @param {NleRate} [rate] sequence rate (the plan's)
 * @returns {PlacedMarkers}
 */
export function placeMarkers(markers, plan, rate = plan.rate) {
  const stack = sequenceMarkers(markers, plan, rate);
  /** @type {ClipMarker[]} */
  const clips = [];
  /** @type {TrackMarker[]} */
  const tracks = [];
  let dropped = 0;

  /* every clip of the plan by its film clip id: `name` is that id, and one marker belongs on each instance of it */
  /** @type {Map<string, { clip: NleClip, file: NleFile | undefined, video: boolean, track: number }[]>} */
  const byName = new Map();
  let audioBase = plan.video.length;
  for (const [ti, track] of plan.video.entries()) {
    for (const clip of track.clips) byName.set(clip.name, [...(byName.get(clip.name) ?? []), { clip, file: plan.files.find((f) => f.id === clip.fileId), video: true, track: ti }]);
  }
  for (const [ti, track] of plan.audio.entries()) {
    for (const clip of track.clips) byName.set(clip.name, [...(byName.get(clip.name) ?? []), { clip, file: plan.files.find((f) => f.id === clip.fileId), video: false, track: audioBase + ti }]);
  }

  const clamp = (/** @type {number} */ frame) => Math.max(0, Math.min(plan.durationFrames, frame));
  for (const m of markers) {
    if (!m.clip) continue;
    const name = m.name || m.id;
    const found = byName.get(m.clip);
    if (!found?.length) { dropped++; continue; }
    /* one marker lands on every instance of its clip; only when none of them can hold it — each fell in a handle the
       export trimmed away, or no video instance took it back — does it go to a track or get counted as dropped */
    let held = false, fallback = null;
    for (const { clip, file, video, track } of found) {
      const speed = clip.speed ?? 1;
      if (!file) continue;
      const atClip = onClip(m, clip, file, rate);
      if (!atClip) continue;
      const { frame, domain } = atClip;
      // Rounding the marker on the sequence clock first can move it before a linked clip's trim.
      const native = domain === 'source' && file.sourceDuration && file.nativeRate ? file.nativeRate.fps : undefined;
      const point = native ? Math.round(m.t * native) : frame;
      const first = native ? clip.nativeRange?.start ?? Math.round(clip.in * native / rate.fps) : clip.in;
      const last = native ? clip.nativeRange?.end ?? Math.round(clip.out * native / rate.fps) : clip.out;
      if (point >= first && point <= last) {
        clips.push({ id: m.id, name, color: m.color, clipId: clip.id, frame, domain, ...(native ? { nativeFrame: point } : {}) });
        held = true;
        continue;
      }
      /* outside the part of the file its clip uses: the same moment on the timeline, on the track that holds it. A
         source-backed file counts from the file's own frame; a baked one from the clip's first frame. */
      const delta = native ? (point - first) * rate.fps / native : domain === 'source' ? frame - clip.in : frame;
      const at = Math.round(clip.start + delta / speed);
      if (video && Number.isFinite(at)) fallback ??= { track, frame: clamp(at) };
    }
    if (!held) {
      if (fallback) tracks.push({ id: m.id, name, color: m.color, ...fallback });
      else dropped++;
    }
  }
  return { stack, clips, tracks, dropped };
}
