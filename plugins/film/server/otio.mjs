// @ts-check
/**
 * The timeline as an OpenTimelineIO document (`.otio`): JSON in the schema's own shapes — `Timeline.1`, `Stack.1`,
 * `Track.1`, `Clip.2`, `Gap.1`, `ExternalReference.1`, `Marker.1`, `LinearTimeWarp.1` — which Kdenlive opens natively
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
import { otioMarkerColor, placeMarkers } from './nle-markers.mjs';

/**
 * @typedef {import('./nle.mjs').NleTimeline} NleTimeline
 * @typedef {import('./nle.mjs').NleRate} NleRate
 * @typedef {import('./nle.mjs').NleClip} NleClip
 * @typedef {import('./nle.mjs').NleFile} NleFile
 * @typedef {import('./nle-markers.mjs').Marker} Marker
 * @typedef {ReturnType<typeof placeMarkers>} PlacedMarkers
 */

/** The schema names and versions this writer emits (OTIO's core types). */
const SCHEMA = /** @type {const} */ ({
  timeline: 'Timeline.1', stack: 'Stack.1', track: 'Track.1', clip: 'Clip.2', gap: 'Gap.1',
  reference: 'ExternalReference.1', marker: 'Marker.1', warp: 'LinearTimeWarp.1',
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
  colors: otioMarkerColor(marker.color),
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

  /** A marker on the stack or a track: sequence frames; on a clip: its file's frames, relative to what holds it. */
  const markersFor = (/** @type {string} */ holder) => {
    /** @param {{ id: string, name: string, color: string, frame: number }} m @param {NleRate} r */
    const at = (m, r) => ({ OTIO_SCHEMA: SCHEMA.marker, ...markerObject(m), marked_range: range(m.frame, 0, r), style: 'Marker' });
    if (holder === 'stack') return placed.stack.map((m) => at(m, rate));
    const clip = timeline.video.concat(timeline.audio).flatMap((t) => t.clips).find((c) => c.id === holder);
    if (!clip) return [];
    const file = files.get(clip.fileId);
    const native = file ? nativeOf(file) : rate;
    /* a clip marker sits where its clip shows it: for a source-backed file, back from `source_range.start_time` to the
       file's first frame and on from there — both clocks converted to the file's own frames; for a baked one, straight
       from the clip's first frame of the sequence */
    return placed.clips.filter((m) => m.clipId === holder).map((m) => at({
      ...m,
      frame: m.domain === 'source' ? (file ? toNative(m.frame, native) : m.frame) - toNative(clip.in, native) : m.frame,
    }, native));
  };

  /** One media reference per clip: never shared, so `link` and `copy` both need no bookkeeping. A path a reader can
   *  open whole — see the header for why it is not a URL. Media the export wrote into its own folder (`mediaBase`) is
   *  named from that folder, so moving the folder needs no relinking; a linked original elsewhere keeps its own path.
   * @param {NleFile} file @param {NleRate} native */
  const reference = (file, native) => ({
    OTIO_SCHEMA: SCHEMA.reference,
    target_url: mediaBase && inside(file.path, mediaBase) ? relative(mediaBase, file.path) : file.path,
    /* the plan measures a file's length on the sequence clock; in the reference it is the file's own frames */
    available_range: range(0, toNative(file.durationFrames, native), native),
    media_reference_mask: null,
    metadata: {},
  });

  /** Everything OTIO has no field for, in one place a reader can find. @param {NleClip} clip @param {NleFile | undefined} file */
  const openfilmMeta = (clip, file) => {
    const track = trackOf(clip);
    return {
      ...(clip.motion ? { motion: { scale: clip.motion.scale, center: clip.motion.center } } : {}),
      ...(clip.gain !== undefined ? { gain: clip.gain } : {}),
      ...(clip.levels?.length ? { levels: clip.levels } : {}),
      /* the sound role lives on the track OTIO does carry; its source row and link group do not */
      ...(track?.role ? { role: track.role } : {}),
      ...(clip.sourceRow ? { source_row: clip.sourceRow } : {}),
      ...(clip.linkGroup ? { link_group: clip.linkGroup } : {}),
      ...(file?.timecode ? { timecode: file.timecode.value } : {}),
      enabled: clip.enabled,
      ...(clip.speed !== undefined ? { speed: clip.speed } : {}),
    };
  };

  /** The plan's track that holds a clip — where its sound role lives. @param {NleClip} clip */
  const trackOf = (clip) => timeline.video.concat(timeline.audio).find((t) => t.clips.some((c) => c.id === clip.id));

  /** @param {NleClip} clip */
  const clipObject = (clip) => {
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
    const from = toNative(clip.in, native), length = warped ? toNative(clip.end - clip.start, native) : toNative(clip.out, native) - from;
    return {
      OTIO_SCHEMA: SCHEMA.clip,
      name: clip.name,
      enabled: clip.enabled,
      active_media_reference_key: 'MAIN',
      media_references: { MAIN: reference(file, native) },
      source_range: range(from, length, native),
      effects: warped ? [{ OTIO_SCHEMA: SCHEMA.warp, name: 'OpenFilm speed', enabled: true, time_scalar: clip.speed }] : [],
      markers: markersFor(clip.id),
      metadata: { openfilm: openfilmMeta(clip, file) },
    };
  };

  /** Gaps before and between a track's clips (never after the last: OTIO ends where its media does).
   * @param {NleClip[]} clips */
  const children = (clips) => {
    /** @type {Record<string, unknown>[] } */
    const out = [];
    let cursor = 0;
    for (const clip of [...clips].sort((a, b) => a.start - b.start)) {
      if (clip.start > cursor) out.push({ OTIO_SCHEMA: SCHEMA.gap, name: 'Gap', enabled: true, source_range: range(0, clip.start - cursor, rate), metadata: {} });
      out.push(clipObject(clip));
      cursor = Math.max(cursor, clip.end);
    }
    return out;
  };

  /** @param {import('./nle.mjs').NleTrack} track @param {'Video' | 'Audio'} kind @param {number} index */
  const trackObject = (track, kind, index) => ({
    OTIO_SCHEMA: SCHEMA.track,
    name: track.name,
    kind,
    enabled: track.enabled,
    children: children(track.clips),
    /* a clip marker whose used range was trimmed away, put back on the track that holds it at its sequence frame */
    markers: placed.tracks.filter((m) => m.track === index).map((m) => ({ OTIO_SCHEMA: SCHEMA.marker, ...markerObject(m), marked_range: range(m.frame, 0, rate), style: 'Marker' })),
    metadata: { openfilm: { enabled: track.enabled, ...(track.sourceTrack !== undefined ? { source_track: track.sourceTrack } : {}), ...(track.role ? { role: track.role } : {}) } },
  });

  return {
    OTIO_SCHEMA: SCHEMA.timeline,
    name: timeline.name,
    global_start_time: time(0, rate),
    source_range: null,
    markers: markersFor('stack'),
    metadata: { openfilm: { stage: { w: timeline.width, h: timeline.height }, fps: rate.fps } },
    tracks: {
      OTIO_SCHEMA: SCHEMA.stack,
      name: 'Tracks',
      children: [
        ...timeline.video.map((t, i) => trackObject(t, 'Video', i)),
        ...timeline.audio.map((t, i) => trackObject(t, 'Audio', timeline.video.length + i)),
      ],
      /* the film's own markers, mirrored: Kdenlive reads the Stack's, other tools the Timeline's (see the header) */
      markers: markersFor('stack'),
      metadata: {},
    },
  };
}
