// @ts-check
import { basename } from 'node:path';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { xmlEscape } from './nle.mjs';

export const PREPARE_KDENLIVE = 'Prepare Kdenlive project.command';

/** A copied, same-clock camera shot with readable source timecode. The standard OTIO remains
 * the main delivery. Other tracks, media transformations and guides need the full interchange.
 * @param {import('./nle.mjs').NleTimeline} plan @param {boolean} hasGuides */
export function kdenliveCut(plan, hasGuides) {
  if (!plan.rate.ntsc || ![30, 60].includes(plan.rate.timebase) || hasGuides || plan.sequenceMarkers?.length || plan.audio.some(t => t.clips.length) || plan.video.length !== 1 || plan.files.length !== 1) return null;
  const [track] = plan.video;
  const [clip] = track.clips;
  const [file] = plan.files;
  const video = file.video;
  if (!track.enabled || track.clips.length !== 1 || !clip.enabled || clip.fileId !== file.id || !video || file.audio
    || file.job.kind !== 'copy' || !file.timecode || !file.nativeRate || video.alpha || video.still
    || file.nativeRate.fps !== plan.rate.fps || file.timecode.rate.fps !== plan.rate.fps
    || video.w !== plan.width || video.h !== plan.height || !/\.mov$/i.test(file.name)
    || !clip.linkGroup || clip.sequence || clip.motion || clip.draftMotion || clip.draftLook || clip.rasterCrop || (clip.speed ?? 1) !== 1
    || clip.start !== 0 || clip.end !== plan.durationFrames || clip.in <= 0 || clip.out > file.durationFrames
    || clip.out - clip.in !== plan.durationFrames) return null;
  const { timebase, ntsc } = plan.rate;
  return { name: plan.name, filename: basename(file.path), width: plan.width, height: plan.height,
    num: timebase * (ntsc ? 1000 : 1), den: ntsc ? 1001 : 1, frames: file.durationFrames, start: clip.in, end: clip.out };
}

/** Offer the native route only for a verified, progressive, same-clock ProRes original. Timecode
 * labels alone do not prove constant cadence, aperture, or even that the first picture starts at zero.
 * At most one bounded probe per eligible export, leaving the ordinary OTIO available on failure.
 * @param {NonNullable<ReturnType<typeof kdenliveCut>>} shot @param {string} path @param {AbortSignal} signal */
export async function matchesKdenliveSource(shot, path, signal) {
  if (shot.frames > 1200) return false;
  try {
    const fields = 'stream=codec_type,codec_name,field_order,width,height,sample_aspect_ratio,color_primaries,color_transfer,color_space,color_range,start_pts,time_base,nb_frames:stream_tags=rotate:stream_side_data=side_data_type:packet=pts,duration';
    const { stdout } = await promisify(execFile)('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', fields,
      '-of', 'json', path], { signal, timeout: 1500, maxBuffer: 512 * 1024 });
    const { streams, packets } = parseFfprobeJson(stdout);
    if (streams?.length !== 1 || packets?.length !== shot.frames) return false;
    const [v] = streams;
    if (v.codec_name !== 'prores' || v.field_order !== 'progressive' || v.width !== shot.width || v.height !== shot.height
      || (v.sample_aspect_ratio && v.sample_aspect_ratio !== '1:1') || v.start_pts !== 0 || Number(v.nb_frames) !== shot.frames
      || v.side_data_list?.length || Object.keys(v.tags ?? {}).some(k => k.toLowerCase() === 'rotate')
      || (v.color_range && v.color_range !== 'tv') || [v.color_primaries, v.color_transfer, v.color_space].some(v => v && v !== 'bt709')) return false;
    const [num, den] = String(v.time_base).split('/').map(Number);
    const step = den * shot.den / (num * shot.num);
    return Number.isSafeInteger(step) && step > 0 && packets.every((/** @type {{pts:number, duration:number}} */ p, /** @type {number} */ i) => p.pts === i * step && p.duration === step);
  } catch {
    signal.throwIfAborted();
    return false;
  }
}

/** @param {NonNullable<ReturnType<typeof kdenliveCut>>} shot @param {string} program */
export function kdenliveDelivery(shot, program) {
  const uid = '{' + randomUUID() + '}';
  const name = xmlEscape(shot.filename);
  const resource = '<property name="resource">media/' + name + '</property>';
  const source = resource + '<property name="mlt_service">avformat</property><property name="kdenlive:id">10</property><property name="kdenlive:clipname">' + name + '</property>';
  const duration = shot.end - shot.start;
  // Both the sequence clip and the bin producer refer to the entire copied original.
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<mlt producer="main_bin" LC_NUMERIC="C" version="7.43.0">
  <profile description="OpenFilm" width="${shot.width}" height="${shot.height}" progressive="1" frame_rate_num="${shot.num}" frame_rate_den="${shot.den}" sample_aspect_num="1" sample_aspect_den="1" display_aspect_num="${shot.width}" display_aspect_den="${shot.height}" colorspace="709"/>
  <producer id="black"><property name="length">2147483647</property><property name="resource">black</property><property name="mlt_service">color</property><property name="eof">continue</property><property name="kdenlive:playlistid">black_track</property></producer>
  <chain id="source">${source}</chain>
  <playlist id="cut"><entry producer="source" in="${shot.start}" out="${shot.end - 1}"/></playlist>
  <playlist id="empty"/>
  <tractor id="track0" in="0" out="${duration - 1}">
    <property name="kdenlive:trackheight">75</property>
    <track producer="cut" hide="audio"/><track producer="empty" hide="audio"/>
  </tractor>
  <tractor id="${uid}" in="0" out="${duration - 1}">
    <property name="kdenlive:uuid">${uid}</property><property name="kdenlive:clipname">${xmlEscape(shot.name)}</property>
    <property name="kdenlive:sequenceproperties.hasAudio">0</property><property name="kdenlive:sequenceproperties.hasVideo">1</property>
    <property name="kdenlive:producer_type">17</property><property name="kdenlive:id">3</property><property name="kdenlive:folderid">2</property>
    <property name="kdenlive:sequenceproperties.documentuuid">${uid}</property><property name="kdenlive:control_uuid">${uid}</property>
    <property name="kdenlive:sequenceproperties.tracksCount">1</property><property name="kdenlive:maxduration">${duration}</property>
    <track producer="black"/><track producer="track0"/>
  </tractor>
  <chain id="bin0">${source}</chain>
  <playlist id="main_bin">
    <property name="xml_retain">1</property><property name="kdenlive:folder.-1.2">Sequences</property><property name="kdenlive:sequenceFolder">2</property>
    <property name="kdenlive:docproperties.activetimeline">${uid}</property><property name="kdenlive:docproperties.documentid">${Date.now()}</property>
    <property name="kdenlive:docproperties.version">1.1</property><property name="kdenlive:docproperties.patchversion">1</property>
    <property name="kdenlive:docproperties.uuid">${uid}</property><property name="kdenlive:docproperties.sessionid">${uid}</property><property name="kdenlive:docproperties.opensequences">${uid}</property>
    <property name="kdenlive:docproperties.profile">LOCAL_PRESET</property><entry producer="${uid}" in="0" out="0"/><entry producer="bin0"/>
  </playlist>
  <tractor id="master" in="0" out="${duration - 1}"><property name="kdenlive:projectTractor">1</property><track producer="${uid}" in="0" out="${duration - 1}"/></tractor>
</mlt>
`;
  // Kdenlive requires absolute local paths for registered custom profiles. Never put a sender's
  // home directory in an OTIO package. The optional command resolves custom sizes on the receiving Mac.
  const standard = shot.width === 1920 && shot.height === 1080 ? ({ 30000: 'atsc_1080p_2997', 60000: 'atsc_1080p_5994' })[/** @type {30000 | 60000} */ (shot.num)] : null;
  const command = `#!/bin/sh
set -eu
CDPATH= cd -P -- "$(dirname -- "$0")"
exec /usr/bin/osascript -l JavaScript - "$PWD" <<'OPENFILM_KDENLIVE'
const shot = ${JSON.stringify(shot)}
const template = ${JSON.stringify(xml)}
const standard = ${JSON.stringify(standard)}
${program}
OPENFILM_KDENLIVE
`;
  const native = standard ? xml.replace('name="kdenlive:docproperties.profile">LOCAL_PRESET<', 'name="kdenlive:docproperties.profile">' + standard + '<') : null;
  return { command, native };
}
