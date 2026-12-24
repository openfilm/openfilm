// @ts-check
import { pathToFileURL } from 'node:url';
import { sep } from 'node:path';
import { frameSpan, mediaFrames, nestedFirst, nleRate, xmlEscape } from './nle.mjs';
import { filmSubtitleCuesInRange, filmSubtitleSequence, filmSubtitleText } from './film-subtitle.mjs';

const STEM_ROLES = { voice: 'dialogue.Voice', footage: 'dialogue.Footage', sfx: 'effects', music: 'music' };
// FCP's bundled template identifier, resolved by FCP on import rather than by the exporting machine.
const BASIC_TITLE = '.../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti';

/**
 * @typedef {import('./nle.mjs').NleClip} NleClip
 * @typedef {{ start: number, end: number, in: number, clip?: NleClip, children: string[] }} PrimarySegment
 * @typedef {{ enabled: boolean, lane: number, offset: number, kind: 'video' | 'audio',
 *   children?: string[], audio?: string[], audioRole?: string, inheritedSpeed?: number, owner?: NleClip }} ClipPlacement
 * @typedef {{ timeline: import('./nle.mjs').NleTimeline, cues?: readonly import('./film-subtitle.mjs').FilmSubtitleCue[], project?: boolean }} FcpTimeline
 *   A timeline of the document, its subtitles, and whether it is a project (else only a compound clip others play)
 */

/** XML attributes must preserve whitespace in names; text nodes keep literal line breaks. @param {string} value */
const attribute = (value) => xmlEscape(value)
  .replaceAll('\t', '&#9;').replaceAll('\n', '&#10;').replaceAll('\r', '&#13;');

/** Fill only actual gaps; Studio's lowest picture track stays on the primary storyline.
 * @param {readonly NleClip[]} clips @param {number} durationFrames @returns {PrimarySegment[]}
 */
function primaryStoryline(clips, durationFrames) {
  /** @type {PrimarySegment[]} */
  const segments = [];
  let cursor = 0;
  for (const clip of [...clips].sort((a, b) => a.start - b.start)) {
    if (clip.start < cursor) throw new Error(`primary clips overlap at frame ${clip.start}`);
    if (clip.start > cursor) segments.push({ start: cursor, end: clip.start, in: 0, children: [] });
    segments.push({ start: clip.start, end: clip.end, in: clip.in, clip, children: [] });
    cursor = clip.end;
  }
  if (cursor < durationFrames) segments.push({ start: cursor, end: durationFrames, in: 0, children: [] });
  return segments;
}

/** Connections use their parent's source time, rather than sequence time.
 * @param {readonly PrimarySegment[]} primary @param {number} frame
 */
function connectionAt(primary, frame) {
  // primaryStoryline fills gaps in order. A cut belongs to the segment on its right.
  // Overlays, audio and titles can arrive out of order, each with its own connection.
  let lo = 0, hi = primary.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (primary[mid].end <= frame) lo = mid + 1;
    else hi = mid;
  }
  const parent = primary[lo];
  if (!parent || !(frame >= parent.start && frame < parent.end)) throw new Error(`no primary storyline segment at frame ${frame}`);
  return { parent, offset: parent.in + frame - parent.start };
}

/**
 * FCPXML 1.10 adapter for the shared NLE plan. Media is prepared by exports.mjs;
 * HTML pages arrive as rendered ProRes clips. FCP roles and connection times belong here.
 * Several timelines (`[{ timeline, cues, project }]`) are the projects of one event (`name`), their media one set of
 * assets; a timeline another plays as a clip (`sequence`) is a compound clip of it (a `media` of its sequence, played
 * by a `ref-clip`, its sound in it), and a project too unless `project` is false.
 * @param {import('./nle.mjs').NleTimeline | readonly FcpTimeline[]} timelines
 * @param {{ cues?: readonly import('./film-subtitle.mjs').FilmSubtitleCue[], name?: string, mediaBase?: string }} [opts]
 */
export function fcpxmlDocument(timelines, opts = {}) {
  /** @type {readonly FcpTimeline[]} */
  const items = Array.isArray(timelines) ? timelines : [{ timeline: /** @type {import('./nle.mjs').NleTimeline} */ (timelines), cues: opts.cues ?? [] }];
  const order = nestedFirst(items.map((item) => item.timeline));
  const sorted = order.map((t) => /** @type {FcpTimeline} */ (items.find((item) => item.timeline === t)));
  const { rate } = items[0].timeline;
  // A fractional original is measured in source seconds, even when other clips share its file.
  /** @type {Map<string, number>} */
  const measured = new Map();
  for (const { timeline } of items) {
    for (const track of [...timeline.video, ...timeline.audio]) for (const clip of track.clips) {
      if (clip.fcpxmlSourceFrames !== undefined) measured.set(clip.fileId, clip.fcpxmlSourceFrames);
    }
  }
  // This timescale fits a signed 32-bit denominator and has whole ticks for microseconds,
  // 48 kHz samples and every supported NTSC sequence frame.
  const timescale = 600_000_000;
  const ntscMeasured = rate.ntsc && measured.size > 0;
  const ticks = ntscMeasured ? timescale * 1001 / (rate.timebase * 1000) : 1_000_000;
  // Multiplying measured seconds by the rate and back into ticks can land just
  // below an integer. Only absorb floating-point roundoff; floor a real fraction.
  const lastTick = (/** @type {number} */ frames) => {
    const end = frames * ticks;
    const nearest = Math.round(end);
    return ntscMeasured && Math.abs(end - nearest) <= 2 * Number.EPSILON * end ? nearest : Math.floor(end);
  };
  /** Exact rational seconds, including 1001-based rates, without decimal time drift. @param {number} frames @param {typeof rate} [r] */
  const time = (frames, r = rate) => {
    if (ntscMeasured && r === rate && !Number.isInteger(frames)) return `${Math.round(frames * ticks)}/${timescale}s`;
    // Keep the timescale inside a 32-bit denominator for fractional NTSC source frames.
    const precision = Number.isInteger(frames) ? 1 : r.ntsc ? 10_000 : 1_000_000;
    return `${Math.round(frames * precision) * (r.ntsc ? 1001 : 1)}/${r.timebase * (r.ntsc ? 1000 : 1) * precision}s`;
  };
  const decimal = (/** @type {number} */ n) => String(Math.round(n * 1e6) / 1e6);
  const decibels = (/** @type {number} */ gain) => `${decimal(20 * Math.log10(Math.max(0.000001, gain)))}dB`;
  const format = (/** @type {string} */ id, /** @type {number} */ w, /** @type {number} */ h, r = rate) =>
    `    <format id="${id}" frameDuration="${time(1, r)}" width="${w}" height="${h}" colorSpace="1-1-1 (Rec. 709)"/>`;
  /* a sequence format for each frame size (the first `sequence-format`), then each file once, however many use it */
  /** @type {Map<string, string>} */
  const sequenceFormats = new Map();
  const resources = /** @type {string[]} */ ([]);
  for (const { timeline } of items) {
    const size = `${timeline.width}x${timeline.height}`;
    if (sequenceFormats.has(size)) continue;
    const id = sequenceFormats.size ? `sequence-format-${sequenceFormats.size + 1}` : 'sequence-format';
    sequenceFormats.set(size, id);
    resources.push(format(id, timeline.width, timeline.height));
  }
  const formatOf = (/** @type {import('./nle.mjs').NleTimeline} */ t) => /** @type {string} */ (sequenceFormats.get(`${t.width}x${t.height}`));
  /** @type {Map<string, import('./nle.mjs').NleFile>} */
  const files = new Map();
  /** @param {import('./nle.mjs').NleFile} file @param {number} [speed] */
  const mediaLength = (file, speed = 1) => {
    if (!file.sourceDuration) return time(file.durationFrames / speed);
    return file.nativeRate ? time(mediaFrames(file, rate) / speed, file.nativeRate)
      : `${Math.round(file.sourceDuration * 1e6 / speed)}/1000000s`;
  };
  // The outer clip and unrelated connections remain on the sequence clock. Its video
  // and embedded sound share the original recording's clock inside the clip.
  /** @param {NleClip} clip @param {number} [delta] @param {number} [speed] */
  const sourceTime = (clip, delta = 0, speed = 1) => {
    const native = files.get(clip.fileId)?.nativeRate;
    return native && clip.nativeRange ? time((clip.nativeRange.start + delta * native.fps / rate.fps) / speed, native)
      : time((clip.in + delta) / speed);
  };
  // A fractional slow cut uses the measured source clock. Another clip using the same
  // asset can still reference its rounded frame boundary, even in another timeline.
  /** @type {Map<string, number>} */
  const assetFrames = new Map();
  for (const { timeline } of items) {
    for (const file of timeline.files) if (!files.has(file.id)) files.set(file.id, file);
    for (const track of [...timeline.video, ...timeline.audio]) for (const clip of track.clips) {
      const bound = measured.get(clip.fileId);
      // A short normal cut needs only its referenced range. A full rounded cut or
      // a separate time map can still require the entire rounded asset declaration.
      const fits = bound !== undefined && (clip.speed ?? 1) === 1 && clip.out <= bound
        && clip.in + (clip.end - clip.start) <= bound;
      const frames = clip.fcpxmlSourceFrames ?? (fits ? bound : files.get(clip.fileId)?.durationFrames);
      if (frames !== undefined) assetFrames.set(clip.fileId, Math.max(assetFrames.get(clip.fileId) ?? 0, frames));
    }
  }
  // FCPXML resolves a relative media-rep URL against the document. Keep external originals at their file URLs.
  const baseUrl = opts.mediaBase ? pathToFileURL(opts.mediaBase + sep).href : null;
  for (const file of files.values()) {
    const video = file.video;
    const absolute = pathToFileURL(file.path).href;
    const src = baseUrl && file.job?.kind !== 'link' && absolute.startsWith(baseUrl) ? './' + absolute.slice(baseUrl.length) : absolute;
    if (video) resources.push(format(`format-${file.id}`, video.w, video.h, video.fps ? nleRate(video.fps) : rate));
    resources.push(
      `    <asset id="${file.id}" name="${attribute(file.name)}" start="0s" duration="${measured.has(file.id) ? time(assetFrames.get(file.id) ?? file.durationFrames) : mediaLength(file)}"`
        + (video ? ` hasVideo="1" format="format-${file.id}" videoSources="1"` : '')
        + (file.audio ? ` hasAudio="1" audioSources="1" audioChannels="${file.audio.channels}" audioRate="${file.audio.sampleRate}"` : '') + '>',
      `      <media-rep kind="original-media" src="${attribute(src)}"/>`,
      '    </asset>',
    );
  }
  /* the timelines another plays: a compound clip each */
  const nestedKeys = new Set(items.flatMap((item) => [...item.timeline.video, ...item.timeline.audio].flatMap((t) => t.clips.flatMap((c) => (c.sequence !== undefined ? [c.sequence] : [])))));
  const compounds = new Map(sorted.flatMap((item, i) => (item.timeline.key !== undefined && nestedKeys.has(item.timeline.key) ? [[item.timeline.key, { id: `media-${i + 1}`, item }]] : [])));
  let titleCount = 0;
  /** @type {string[]} */
  const titleEffect = [];
  /** @type {string[]} */
  const media = [];

  /**
   * A timeline's spine: its lowest picture track the primary storyline, the rest connected to it.
   * @param {FcpTimeline} item
   */
  const spineOf = ({ timeline, cues = [] }) => {
    const { width, height } = timeline;
    const sequenceFormat = formatOf(timeline);
    /* mixed stems carry the sound (a role's track names its role too, so the stems are told by their files) */
    const stems = timeline.files.some((file) => file.job?.kind === 'stem');
    /** a clip of another timeline's sound (the compound clip plays it), by its picture's link */
    const nestedSound = new Map(timeline.audio.flatMap((track) => track.clips.flatMap((clip) => (clip.sequence !== undefined && clip.linkGroup ? [[clip.linkGroup, clip]] : []))));
    /** @param {NleClip} clip @param {ClipPlacement} placement */
    const clipXml = (clip, { enabled, lane, offset, kind, children = [], audio = [], audioRole, inheritedSpeed = 1, owner }) => {
      const compound = clip.sequence !== undefined ? compounds.get(clip.sequence) : undefined;
      if (clip.sequence !== undefined && !compound) throw new Error(`clip ${clip.id} plays a missing timeline ${clip.sequence}`);
      const tag = compound ? 'ref-clip' : kind === 'video' ? 'clip' : 'audio';
      const speed = (clip.speed ?? 1) / inheritedSpeed;
      const span = (clip.end - clip.start) * inheritedSpeed;
      // Nested source audio follows its picture's map in source frames. Quantize
      // both endpoints before subtracting so the last tick cannot pass EOF.
      const bound = clip.fcpxmlSourceFrames;
      const duration = kind === 'audio' && inheritedSpeed < 1 && speed === 1 && bound !== undefined && clip.in + span > bound
        ? (lastTick(bound) - Math.round(clip.in * ticks)) / ticks : span;
      const pad = lane === 0 ? '            ' : '              ';
      const sound = compound && clip.linkGroup ? nestedSound.get(clip.linkGroup) : undefined;
      const attrs = compound ? [
        `ref="${compound.id}"`, `name="${attribute(clip.name)}"`, `lane="${lane}"`, `offset="${time(offset)}"`, `start="${time(clip.in / speed)}"`,
        `duration="${time(duration)}"`, `enabled="${enabled && clip.enabled ? 1 : 0}"`,
        /* its sound is the timeline's own unless the film's is in stems (then in them) or the clip is silent */
        ...(stems || !sound || !sound.enabled ? ['srcEnable="video"'] : []),
      ] : [
        ...(kind === 'audio' ? [`ref="${clip.fileId}"`] : [`format="${sequenceFormat}"`]), `name="${attribute(clip.name)}"`, `lane="${lane}"`,
        `offset="${owner ? sourceTime(owner, offset - owner.in) : time(offset)}"`, `start="${kind === 'audio' ? sourceTime(clip, 0, speed) : time(clip.in)}"`, `duration="${time(duration)}"`,
        `enabled="${enabled && clip.enabled ? 1 : 0}"`,
      ];
      if (audioRole) attrs.push(`role="${attribute(audioRole)}"`);
      const lines = [`${pad}<${tag} ${attrs.join(' ')}>`];
      const retime = () => {
        if (Math.abs(speed - 1) <= 1e-6) return;
        const file = compound ? null : files.get(clip.fileId);
        const length = (/** @type {number} */ divisor) => clip.fcpxmlSourceFrames !== undefined ? time(clip.fcpxmlSourceFrames / divisor) : file ? mediaLength(file, divisor) : time((compound?.item.timeline.durationFrames ?? clip.out) / divisor);
        lines.push(`${pad}  <timeMap preservesPitch="1">`,
          `${pad}    <timept time="0s" value="0s" interp="linear"/>`,
          `${pad}    <timept time="${length(speed)}" value="${length(1)}" interp="linear"/>`, `${pad}  </timeMap>`);
      };
      const transform = () => {
        if (!clip.motion) return;
        const { scale, center } = clip.motion;
        const position = `${decimal(center.h * width / height * 100)} ${decimal(-center.v * 100)}`;
        lines.push(`${pad}  <adjust-transform position="${position}" scale="${decimal(scale / 100)} ${decimal(scale / 100)}"/>`);
      };
      if (compound) {
        retime();
        lines.push(`${pad}  <adjust-conform type="none"/>`);
        transform();
        if (sound?.gain !== undefined && !stems) lines.push(`${pad}  <adjust-volume amount="${decibels(sound.gain)}"/>`);
      } else if (kind === 'video') {
        lines.push(`${pad}  <video ref="${clip.fileId}" name="${attribute(clip.name)}" offset="${time(clip.in)}" start="${sourceTime(clip, 0, speed)}" duration="${time(duration)}">`);
        retime();
        // Disable automatic fitting: the planner's scale is relative to the source's own pixels.
        lines.push(`${pad}  <adjust-conform type="none"/>`);
        transform();
        // FCP keeps footage audio connected when it is nested inside the video component.
        lines.push(...audio, `${pad}  </video>`);
      } else {
        retime();
        if (clip.levels?.length) {
          lines.push(`${pad}  <adjust-volume>`, `${pad}    <param name="amount">`, `${pad}      <keyframeAnimation>`);
          for (const key of clip.levels) {
            lines.push(`${pad}        <keyframe time="${sourceTime(clip, key.when * (clip.speed ?? 1))}" value="${decibels(key.value)}"/>`);
          }
          lines.push(`${pad}      </keyframeAnimation>`, `${pad}    </param>`, `${pad}  </adjust-volume>`);
        } else if (clip.gain !== undefined) lines.push(`${pad}  <adjust-volume amount="${decibels(clip.gain)}"/>`);
      }
      return [...lines, ...children, `${pad}</${tag}>`];
    };
    const main = timeline.video[0];
    const primary = primaryStoryline(main?.clips ?? [], timeline.durationFrames);
    const sourceTracks = [...new Set(timeline.audio.flatMap((track) => track.sourceTrack === undefined ? [] : [track.sourceTrack]))]
      .sort((a, b) => a - b);
    const audioRoles = new Map(sourceTracks.map((track, i) => [track, `OpenFilm A${i + 1}`]));
    /** Paired footage sound follows its own picture; unrelated sound stays connected to the primary storyline.
     * @type {Map<string, { start: number, in: number, speed: number, children: string[], owner: NleClip }>}
     */
    const linked = new Map();
    for (const segment of primary) {
      if (!segment.clip?.linkGroup) continue;
      const children = /** @type {string[]} */ ([]);
      linked.set(segment.clip.linkGroup, { start: segment.start, in: segment.in, speed: segment.clip.speed ?? 1, children, owner: segment.clip });
    }
    const overlays = timeline.video.slice(1).flatMap((track, i) => track.clips.map((clip) => {
      const { parent, offset } = connectionAt(primary, clip.start);
      const audio = /** @type {string[]} */ ([]);
      if (clip.linkGroup) linked.set(clip.linkGroup, { start: clip.start, in: clip.in, speed: clip.speed ?? 1, children: audio, owner: clip });
      return { clip, parent, offset, lane: i + 1, enabled: track.enabled, audio };
    }));
    timeline.audio.forEach((track, i) => {
      const role = track.role ? STEM_ROLES[track.role] : track.sourceTrack === undefined ? undefined : audioRoles.get(track.sourceTrack);
      /* another timeline's sound is in its compound clip */
      for (const clip of track.clips.filter((c) => c.sequence === undefined)) {
        const audioRole = clip.sourceRow ? `OpenFilm ${clip.sourceRow}` : role;
        const picture = clip.linkGroup ? linked.get(clip.linkGroup) : undefined;
        const parent = picture ?? connectionAt(primary, clip.start).parent;
        const inheritedSpeed = picture?.speed ?? 1;
        const offset = parent.in + (clip.start - parent.start) * inheritedSpeed;
        parent.children.push(...clipXml(clip, { enabled: track.enabled, lane: -i - 1, offset, kind: 'audio', audioRole, inheritedSpeed, owner: picture?.owner }));
      }
    });
    for (const { clip, parent, ...placement } of overlays) {
      parent.children.push(...clipXml(clip, { ...placement, kind: 'video' }));
    }
    const subtitleCues = filmSubtitleCuesInRange(cues, 0, timeline.durationFrames / rate.fps * 1000);
    // Basic Title scales its 1080-high template to the sequence; only the aspect ratio changes its point size.
    const fontSize = 48 * Math.min(width, height) / height;
    // FCPXML stores twice the Blur value shown in FCP’s text inspector.
    const shadowBlurRadius = decimal(fontSize * 0.22 * 2);
    for (const { startMs, durMs, cues: together } of filmSubtitleSequence(subtitleCues)) {
      const span = frameSpan(startMs / 1000, (startMs + durMs) / 1000, rate);
      if (span.end <= span.start) continue;
      const { parent, offset } = connectionAt(primary, span.start);
      if (titleCount === 0) titleEffect.push(`    <effect id="subtitle-title" name="Basic Title" uid="${BASIC_TITLE}"/>`);
      const styleId = `subtitle-style-${++titleCount}`;
      const attrs = [
        'ref="subtitle-title"', `name="${attribute(together.map((c) => c.text).join('\n'))}"`, `lane="${Math.max(1, timeline.video.length)}"`,
        `offset="${time(offset)}"`, 'start="0s"', `duration="${time(span.end - span.start)}"`, 'role="titles.OpenFilm Subtitles"',
      ];
      // Ordinary titles stay with the picture layers; native captions use FCP's separate caption area.
      // A negative strokeWidth keeps both the face and outline.
      parent.children.push(
        `              <title ${attrs.join(' ')}>`,
        `                <text><text-style ref="${styleId}">${xmlEscape(together.map(filmSubtitleText).join('\n'))}</text-style></text>`,
        `                <text-style-def id="${styleId}">`,
        `                  <text-style font="Helvetica" fontSize="${decimal(fontSize)}" fontColor="1 1 1 1"`
          + ' strokeColor="0 0 0 1" strokeWidth="-2" shadowColor="0 0 0 0.72"'
          + ` shadowOffset="${decimal(fontSize * 0.05)} 270" shadowBlurRadius="${shadowBlurRadius}" alignment="center"/>`,
        '                </text-style-def>',
        '                <adjust-transform position="0 -40"/>',
        '              </title>',
      );
    }
    const spine = primary.flatMap((segment) => {
      if (segment.clip) return clipXml(segment.clip, {
        enabled: main?.enabled ?? true, lane: 0, offset: segment.start, kind: 'video', children: segment.children, audio: segment.clip.linkGroup ? linked.get(segment.clip.linkGroup)?.children : undefined,
      });
      return [
        `            <gap name="OpenFilm" offset="${time(segment.start)}" start="0s" duration="${time(segment.end - segment.start)}">`,
        ...segment.children, '            </gap>',
      ];
    });
    return spine;
  };
  /** A timeline's sequence, its spine `pad` deep. @param {FcpTimeline} item @param {string} pad */
  const sequenceXml = (item, pad) => [
    `${pad}<sequence format="${formatOf(item.timeline)}" duration="${time(item.timeline.durationFrames)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">`,
    `${pad}  <spine>`, ...spineOf(item).map((line) => (pad.length >= 8 ? `${' '.repeat(pad.length - 8)}${line}` : line.slice(8 - pad.length))), `${pad}  </spine>`, `${pad}</sequence>`,
  ];
  /* compound clips before what plays them; their spines moved in to sit in a media */
  for (const [, { id, item }] of compounds) {
    media.push(`    <media id="${id}" name="${attribute(item.timeline.name)}">`, ...sequenceXml(item, '      '), '    </media>');
  }
  const projects = sorted.filter((item) => item.project !== false);
  const name = opts.name ?? projects[0]?.timeline.name ?? items[0].timeline.name;
  /* spines first: their subtitles add the title effect to the resources */
  const projectLines = projects.flatMap((item) => [`      <project name="${attribute(item.timeline.name)}">`, ...sequenceXml(item, '        '), '      </project>']);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE fcpxml>', '<fcpxml version="1.10">', '  <resources>',
    ...resources, ...titleEffect, ...media, '  </resources>', '  <library>', `    <event name="${attribute(name)}">`,
    ...projectLines,
    '    </event>', '  </library>', '</fcpxml>', '',
  ].join('\n');
}
