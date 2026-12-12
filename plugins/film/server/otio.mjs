// @ts-check
/**
 * The timeline as an OpenTimelineIO document (`.otio`): JSON in the schema's own shapes — `Timeline.1`, `Stack.1`,
 * `Track.1`, `Clip.2`, `Gap.1`, `ExternalReference.1`, `Marker.2`, `LinearTimeWarp.1` — which Kdenlive opens natively
 * (File › OpenTimelineIO import, since 25.04) and other pipeline tools read with the `opentimelineio` library. What
 * OTIO carries is what it applies: tracks and their order, cuts and gaps, one media link per clip, a clip's speed, and
 * markers — the sequence's as stack markers (Kdenlive's timeline guides), each clip's on its clip. What OTIO has no
 * field for stays in `metadata.openfilm`, where a tool that knows OpenFilm can pick it up and a person can read it:
 * the stage and fps (OTIO carries no render size — Kdenlive takes the picture size from the first video clip), a
 * clip's Basic Motion scale and centre, its sound gain and volume keyframes, its role and source row, its link group,
 * its timecode, and a track's `enabled`, which OTIO's `Track.1` has no place for (it is written as `enabled` too:
 * readers only pick up fields they know).
 *
 * The rules that follow the plan (nle.mjs) and the other writers:
 *   · Every `RationalTime.rate` is the file's exact rate — 30000/1001 for 29.97, kept as its double — so a frame count
 *     divided by its rate never drifts by the end of a long sequence. Frame counts of a file are its own frames; a
 *     gap's and a marker on the stack are the sequence's.
 *   · One media reference object per clip, never shared: a source used three times is three references to one URL, so
 *     `link` and `copy` media both work with no instancing bookkeeping.
 *   · No `Transition.1` anywhere, as in the FCPXML and xmeml writers: a transition would fight the handle trimming of
 *     the clips on each side of it and of the transition pages.
 *   · Markers come from nle-markers.mjs: their frames are sequence or file frames there; here each is written relative
 *     to what holds it, which for a clip marker on source-backed media means back to `source_range.start_time`. The
 *     film's own markers are mirrored onto the Stack as well as the Timeline: Kdenlive's importer reads the Stack's
 *     (`otioTimeline->tracks()->markers()`), other tools read the Timeline's, and OTIO's own examples carry both.
 *   · `target_url` is a plain filesystem path, never a `file://` URL. Kdenlive's `OtioImport::resolveFile`
 *     (src/otio/otioimport.cpp) hands it to `QUrl::fromLocalFile`, which treats the string as a *file name*: a URL
 *     stays one literal path segment, and since it does not start with `/` the importer joins it to the folder holding
 *     the `.otio` — "Cannot open file <export folder>/file:///…", reported against 26.04.3. Kdenlive's BUG 504708 fix
 *     (c16f705, in 25.04.2) only replaced an earlier URL-parsing variant with this one: both fail on a URL string, so
 *     no released Kdenlive reads our old form. A decoded path passes through, and a relative one is resolved beside
 *     the `.otio`, which is what `mediaBase` below makes of the copied media.
 */
import { isAbsolute, relative } from 'node:path';
import { mediaFrames } from './nle.mjs';
import { otioMarkerColor, placeMarkers } from './nle-markers.mjs';

/**
 * @typedef {import('./nle.mjs').NleTimeline} NleTimeline
 * @typedef {import('./nle.mjs').NleRate} NleRate
 * @typedef {import('./nle.mjs').NleClip} NleClip
 * @typedef {import('./nle.mjs').NleTrack} NleTrack
 * @typedef {import('./nle.mjs').NleFile} NleFile
 * @typedef {import('./nle-markers.mjs').Marker} Marker
 * @typedef {ReturnType<typeof placeMarkers>} PlacedMarkers
 */

/** The schema names and versions this writer emits (OTIO's core types). */
const SCHEMA = /** @type {const} */ ({
  timeline: 'Timeline.1', stack: 'Stack.1', track: 'Track.1', clip: 'Clip.2', gap: 'Gap.1',
  reference: 'ExternalReference.1', marker: 'Marker.2', warp: 'LinearTimeWarp.1',
  time: 'RationalTime.1', range: 'TimeRange.1',
});

/** A frame count at a rate, exact: the rate is kept as it is (29.97 → 29.97002997002997), never rounded for display. */
const time = (/** @type {number} */ value, /** @type {NleRate} */ rate) => ({ OTIO_SCHEMA: SCHEMA.time, value, rate: rate.fps });
const range = (/** @type {number} */ start, /** @type {number} */ duration, /** @type {NleRate} */ rate) => ({
  OTIO_SCHEMA: SCHEMA.range, start_time: time(start, rate), duration: time(duration, rate),
});

/** A marker as its format names it: `name` falls back to the marker's id, `color` is kept for each writer's table.
 *  `comment` next to it because Kdenlive makes a guide's text from `comment`, while OTIO tools show `name`. */
const markerObject = (/** @type {{ id: string, name: string, color: string }} */ marker) => ({
  name: marker.name,
  comment: marker.name,
  color: otioMarkerColor(marker.color).toUpperCase(),
  colors: otioMarkerColor(marker.color), // compatibility with documents emitted before Marker.2
  metadata: { openfilm: { id: marker.id } },
});

/** Is `path` inside `base` (or the same file)? Both as given: same host, same separators. */
const inside = (/** @type {string} */ path, /** @type {string} */ base) => {
  const rel = relative(base, path);
  return rel === '' || (!!rel && !rel.startsWith('..') && !isAbsolute(rel));
};

/**
 * The timeline as a plain OTIO object; the caller writes it as `JSON.stringify(doc, null, 2)`.
 * @param {NleTimeline} timeline @param {{ markers?: readonly Marker[], mediaBase?: string }} [opts] `mediaBase` is the
 * export's own folder: media written inside it is named relative to it, so the folder can move as a whole.
 */
export function otioDocument(timeline, { markers = [], mediaBase } = {}) {
  const rate = timeline.rate;
  const files = new Map(timeline.files.map((f) => [f.id, f]));
  /** A file's own clock: its native rate when the plan read one, else the sequence's. @param {NleFile} file */
  const nativeOf = (file) => file.nativeRate ?? rate;
  /** The file's frames for a length measured on the sequence clock (the math `fileXml` uses). */
  const toNative = (/** @type {number} */ frames, /** @type {NleRate} */ native) => Math.round(frames / rate.fps * native.fps);
  const placed = placeMarkers(markers, timeline);

  /** @type {Map<string, PlacedMarkers['clips']>} */
  const markersByClip = new Map();
  for (const marker of placed.clips) {
    const list = markersByClip.get(marker.clipId);
    if (list) list.push(marker);
    else markersByClip.set(marker.clipId, [marker]);
  }
  /** @param {{ id: string, name: string, color: string, frame: number }} marker @param {NleRate} clock @param {number} [frame] */
  const markerAt = (marker, clock, frame = marker.frame) => ({
    OTIO_SCHEMA: SCHEMA.marker, ...markerObject(marker), marked_range: range(frame, 0, clock), style: 'Marker',
  });

  /** One media reference per clip: never shared, so `link` and `copy` both need no bookkeeping. A path a reader can
   *  open whole — see the header for why it is not a URL. Media the export wrote into its own folder (`mediaBase`) is
   *  named from that folder, so moving the folder needs no relinking; a linked original elsewhere keeps its own path.
   * @param {NleFile} file @param {NleRate} native */
  const reference = (file, native) => ({
    OTIO_SCHEMA: SCHEMA.reference,
    target_url: mediaBase && file.job?.kind !== 'link' && inside(file.path, mediaBase) ? relative(mediaBase, file.path) : file.path,
    available_range: range(0, mediaFrames(file, rate), native),
    media_reference_mask: null,
    metadata: {},
  });

  /** Everything OTIO has no field for, in one place a reader can find. @param {NleClip} clip @param {NleFile} file @param {NleTrack} track */
  const openfilmMeta = (clip, file, track) => {
    return {
      ...(clip.motion ? { motion: { scale: clip.motion.scale, center: clip.motion.center } } : {}),
      ...(clip.gain !== undefined ? { gain: clip.gain } : {}),
      ...(clip.levels?.length ? { levels: clip.levels } : {}),
      /* the sound role lives on the track OTIO does carry; its source row and link group do not */
      ...(track.role ? { role: track.role } : {}),
      ...(clip.sourceRow ? { source_row: clip.sourceRow } : {}),
      ...(clip.linkGroup ? { link_group: clip.linkGroup } : {}),
      ...(file.timecode ? { timecode: file.timecode.value } : {}),
      enabled: clip.enabled,
      ...(clip.speed !== undefined ? { speed: clip.speed } : {}),
    };
  };

  /** @param {NleClip} clip @param {NleTrack} track */
  const clipObject = (clip, track) => {
    const file = files.get(clip.fileId);
    if (!file) throw new Error(`clip ${clip.id} points at a missing file ${clip.fileId}`);
    const native = nativeOf(file);
    /* the plan counts clip.in/out on the sequence clock — that is what its trims are cut in — so they become this
       file's own frames at its rate, exactly as xmeml's `sourceFrame` does */
    /* a clip at another speed (a LinearTimeWarp) still lasts on its track what `source_range.duration` says: OTIO
       places it by `trimmed_range_in_parent()`, which time effects do not change, and Kdenlive's importer takes its
       length from there and applies no time effect. So its length is its time on the timeline (in the file's frames),
       and the warp says how fast it plays the file from `start_time`: a 2× clip of six seconds of footage is three
       seconds long, and the clip after it starts three seconds later, not six */
    const warped = clip.speed !== undefined && Math.abs(clip.speed - 1) > 1e-6;
    const media = reference(file, native);
    const start = clip.nativeRange?.start ?? toNative(clip.in, native);
    const available = media.available_range.duration.value;
    const from = Math.min(start, available - 1);
    const rounded = warped ? toNative(clip.end - clip.start, native) : (clip.nativeRange?.end ?? toNative(clip.out, native)) - start;
    // A sequence frame may be a fraction of a source frame. Keep its time on the edit even when both
    // native edges round to the same frame, including a cut in the last displayed source frame.
    const requested = rounded > 0 ? rounded : (clip.end - clip.start) * native.fps / rate.fps;
    const length = warped ? requested : Math.min(available - from, requested);
    return {
      OTIO_SCHEMA: SCHEMA.clip,
      name: clip.name,
      enabled: clip.enabled,
      active_media_reference_key: 'MAIN',
      media_references: { MAIN: media },
      source_range: range(from, length, native),
      effects: warped ? [{ OTIO_SCHEMA: SCHEMA.warp, name: 'OpenFilm speed', effect_name: 'LinearTimeWarp', metadata: {}, enabled: true, time_scalar: clip.speed }] : [],
      /* Source markers are relative to the trim on the native clock. Baked markers already count from the clip's start. */
      markers: (markersByClip.get(clip.id) ?? []).map((m) => markerAt(m, native, m.domain === 'source' ? (m.nativeFrame ?? toNative(m.frame, native)) - from : m.frame)),
      metadata: { openfilm: openfilmMeta(clip, file, track) },
    };
  };

  /** Gaps before and between a track's clips (never after the last: OTIO ends where its media does).
   * @param {NleTrack} track */
  const children = (track) => {
    /** @type {(ReturnType<typeof clipObject> | { OTIO_SCHEMA: string, name: string, enabled: boolean, source_range: ReturnType<typeof range>, metadata: object })[]} */
    const out = [];
    let cursor = 0;
    for (const clip of [...track.clips].sort((a, b) => a.start - b.start)) {
      if (clip.start > cursor) out.push({ OTIO_SCHEMA: SCHEMA.gap, name: 'Gap', enabled: true, source_range: range(0, clip.start - cursor, rate), metadata: {} });
      out.push(clipObject(clip, track));
      cursor = Math.max(cursor, clip.end);
    }
    return out;
  };

  /** @param {NleTrack} track @param {'Video' | 'Audio'} kind @param {number} index */
  const trackObject = (track, kind, index) => ({
    OTIO_SCHEMA: SCHEMA.track,
    name: track.name,
    kind,
    enabled: track.enabled,
    children: children(track),
    /* a clip marker whose used range was trimmed away, put back on the track that holds it at its sequence frame */
    markers: placed.tracks.filter((m) => m.track === index).map((m) => markerAt(m, rate)),
    metadata: { openfilm: { enabled: track.enabled, ...(track.sourceTrack !== undefined ? { source_track: track.sourceTrack } : {}), ...(track.role ? { role: track.role } : {}) } },
  });

  return {
    OTIO_SCHEMA: SCHEMA.timeline,
    name: timeline.name,
    global_start_time: time(0, rate),
    source_range: null,
    markers: placed.stack.map((m) => markerAt(m, rate)),
    metadata: { openfilm: { stage: { w: timeline.width, h: timeline.height }, fps: rate.fps } },
    tracks: {
      OTIO_SCHEMA: SCHEMA.stack,
      name: 'Tracks',
      /* OTIO computes Timeline.duration() from this Stack. Without its range, a source clip can set the
         sequence's effective rate, even when global_start_time names a different clock. */
      source_range: range(0, timeline.durationFrames, rate),
      children: [
        ...timeline.video.map((t, i) => trackObject(t, 'Video', i)),
        ...timeline.audio.map((t, i) => trackObject(t, 'Audio', timeline.video.length + i)),
      ],
      /* the film's own markers, mirrored: Kdenlive reads the Stack's, other tools the Timeline's (see the header) */
      markers: placed.stack.map((m) => markerAt(m, rate)),
      metadata: {},
    },
  };
}
