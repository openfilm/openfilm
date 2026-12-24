// @ts-check
import { basename } from 'node:path';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { xmlEscape } from './nle.mjs';
import { workGate } from './work-gate.mjs';

// A copied package has at most four files here. Share two probes across concurrent exports.
const probeSlot = workGate(2);

const probe = promisify(execFile);
const escape = (/** @type {string | number} */ value) => xmlEscape(String(value));
const prop = (/** @type {string} */ name, /** @type {string | number} */ value) =>
  '<property name="' + name + '">' + escape(value) + '</property>';
const uid = () => '{' + randomUUID() + '}';
/** @typedef {import('./nle.mjs').NleTimeline} Timeline */
/** @typedef {import('./nle.mjs').NleFile} Source */
/** @typedef {import('../markers.mjs').Marker} Marker */

/** The receiving editor slips source-backed cuts on OTIO import. For a small, same-rate cut
 * with an independent fixed-level WAV track, it also accepts MLT source in/out points directly.
 * Exclude any transformation the additional native project cannot represent. The exchange doc
 * and the subtitle sidecar remain available in the same package. @param {Timeline} plan */
export function simpleKdenliveMix(plan) {
  if (plan.rate.fps !== 30 || plan.video.length !== 1 || plan.audio.length !== 1
    || !plan.video[0].clips.length || !plan.audio[0].clips.length || !Number.isSafeInteger(plan.durationFrames)
    || plan.durationFrames < 1 || plan.files.length > 4) return false;
  const used = new Set();
  for (const track of [...plan.video, ...plan.audio]) {
    const video = track === plan.video[0];
    if (!track.enabled || track.clips.length > 100) return false;
    let end = 0;
    for (const c of track.clips) {
      const f = plan.files.find(f => f.id === c.fileId);
      if (!f || !c.enabled || (c.speed ?? 1) !== 1 || c.sequence || c.motion || c.draftMotion || c.draftLook || c.rasterCrop
        || c.fadeFrames || c.volumeKeys?.length || c.levels?.length || ![c.start,c.end,c.in,c.out].every(Number.isSafeInteger)
        || c.start < end || c.end > plan.durationFrames || c.in < 0 || c.out > f.durationFrames
        || c.end <= c.start || c.end - c.start !== c.out - c.in || f.job.kind !== 'copy'
        || !Number.isSafeInteger(f.durationFrames) || f.durationFrames < 1 || f.durationFrames > 1200) return false;
      if (video) {
        if (!f.video || f.audio || f.nativeRate?.fps !== 30 || f.video.alpha || f.video.still
          || f.video.w !== plan.width || f.video.h !== plan.height || !/\.mov$/i.test(f.name)) return false;
      } else if (f.video || f.audio?.channels !== 2 || f.audio.sampleRate !== 48_000 || !/\.wav$/i.test(f.name)
        || !Number.isFinite(c.gain ?? 1) || (c.gain ?? 1) <= 0 || c.gain !== track.clips[0].gain || c.linkGroup) return false;
      used.add(f.id);
      end = c.end;
    }
  }
  // OTIO import can also lose a WAV in-point or a fixed level when all video starts at zero.
  const needsAudio = plan.audio[0].clips.some(c => c.in > 0 || (c.gain ?? 1) !== 1);
  return used.size === plan.files.length && (needsAudio || plan.video[0].clips.some(c => c.in > 0))
    && Math.max(...[...plan.video, ...plan.audio].map(t => t.clips[t.clips.length - 1].end)) === plan.durationFrames;
}

/** Bound each probe to the small set of eligible, copied files. A MOV's stream rates alone do
 * not establish constant frame durations, square pixels, or correct presentation order.
 * @param {Source} file @param {string} path @param {AbortSignal} signal */
export async function verifiedKdenliveMixFile(file, path, signal) {
  const streamsOnly = 'stream=index,codec_type,codec_name,codec_tag_string,pix_fmt,width,height,coded_width,coded_height,start_pts,duration_ts,time_base,sample_aspect_ratio,field_order,color_range,color_space,color_transfer,color_primaries,channels,sample_rate:stream_side_data=side_data_type:stream_tags=rotate';
  const fields = file.video ? streamsOnly + ':packet=stream_index,pts,duration' : streamsOnly;
  try {
    const args = ['-v', 'error', '-show_entries', fields, '-of', 'json'];
    if (file.video) args.push('-read_intervals', '%+#1204');
    const { stdout } = await probe('ffprobe', [...args, path], { signal, timeout: 1500, maxBuffer: 512 * 1024 });
    const data = parseFfprobeJson(stdout);
    const streams = data.streams ?? [];
    const media = streams.filter((/** @type {{codec_type:string,codec_tag_string:string}} */ s) =>
      file.video ? !(s.codec_type === 'data' && s.codec_tag_string === 'tmcd') : true);
    if (media.length !== 1) return false;
    const [s] = media;
    const packets = (data.packets ?? []).filter((/** @type {{stream_index:number}} */ p) => p.stream_index === s.index);
    if (!file.video) return s.codec_type === 'audio' && s.codec_name === 'pcm_s16le' && s.channels === 2
      && Number(s.sample_rate) === 48_000 && s.time_base === '1/48000' && (s.start_pts ?? 0) === 0 && s.duration_ts >= file.durationFrames * 1600;
    if (s.codec_name !== 'h264' || s.pix_fmt !== 'yuv420p' || s.field_order !== 'progressive' || s.start_pts !== 0
      || s.width !== file.video.w || s.height !== file.video.h || s.coded_width !== s.width || s.coded_height !== s.height
      || s.sample_aspect_ratio !== '1:1' || s.side_data_list?.length || Object.keys(s.tags ?? {}).some(k => k.toLowerCase() === 'rotate')
      || (s.color_range && s.color_range !== 'tv') || [s.color_space,s.color_transfer,s.color_primaries].some(x => x && x !== 'bt709')
      || packets?.length !== file.durationFrames) return false;
    const [n,d] = String(s.time_base).split('/').map(Number);
    const step = d / (30 * n);
    packets.sort((/** @type {{pts:number}} */ a, /** @type {{pts:number}} */ b) => a.pts - b.pts);
    return Number.isSafeInteger(step) && step > 0 && packets.every((/** @type {{pts:number,duration:number}} */ p, /** @type {number} */ i) => p.pts === i * step && p.duration === step);
  } catch {
    signal.throwIfAborted();
    return false;
  }
}

/** @param {Timeline} plan @param {(file: Source) => string} staged @param {AbortSignal} signal */
export async function canWriteKdenliveMix(plan, staged, signal) {
  if (!simpleKdenliveMix(plan)) return false;
  const budget = AbortSignal.any([signal, AbortSignal.timeout(1500)]);
  try {
    const results = await Promise.all(plan.files.map(async (file) => {
      const release = await probeSlot(budget);
      try {
        budget.throwIfAborted();
        return await verifiedKdenliveMixFile(file, staged(file), budget);
      } finally {
        release();
      }
    }));
    budget.throwIfAborted();
    return results.every(Boolean);
  } catch {
    signal.throwIfAborted();
    return false;
  }
}

/** @param {Timeline} plan @param {readonly Marker[]} markers */
export function kdenliveMixXml(plan, markers) {
  const sequence = uid();
  const media = new Map(plan.files.map((f,i) => [f.id, {id:'src' + i, bin:10+i, f}]));
  const clock = plan.rate.fps;
  const length = plan.durationFrames;
  const colors = ['blue','green','yellow','orange','red','purple'];
  const markerValues = (/** @type {readonly Marker[]} */ list) => list.map(m => ({comment:m.name || m.id, pos:Math.round(m.t * clock), duration:0, type:Math.max(0,colors.indexOf(m.color))}));
  const cats = colors.map((comment,index) => ({index,comment,color:['#0000ff','#00ff00','#ffff00','#ff8000','#ff0000','#8000ff'][index]}));
  const guides = JSON.stringify(markerValues(markers.filter(m => !m.clip)));
  const kinds = [plan.audio[0], plan.video[0]];
  const fields = (/** @type {string} */ k, /** @type {string|number} */ v) => prop('kdenlive:' + k,v);
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>','<mlt producer="main_bin" LC_NUMERIC="C" version="7.43.0">',
    '<profile description="OpenFilm ' + plan.width + 'x' + plan.height + ' 30p" width="' + plan.width + '" height="' + plan.height + '" progressive="1" sample_aspect_num="1" sample_aspect_den="1" display_aspect_num="' + plan.width + '" display_aspect_den="' + plan.height + '" frame_rate_num="30" frame_rate_den="1" colorspace="709"/>',
    '<producer id="bg">' + prop('resource','black') + prop('mlt_service','color') + prop('eof','continue') + prop('length',2147483647) + fields('playlistid','black_track') + '</producer>',
  ];
  for (const {id,bin,f} of media.values()) {
    const clipNames = new Set(kinds.flatMap(t => t.clips).filter(c => c.fileId === f.id).map(c => c.name));
    const marks = markers.filter(m => m.clip && clipNames.has(m.clip));
    out.push('<chain id="' + id + '">' + prop('resource','media/' + basename(f.path)) + prop('mlt_service','avformat') + fields('id',bin) + fields('clipname',f.name)
      + (marks.length ? fields('markers', JSON.stringify(markerValues(marks))) : '') + '</chain>');
  }
  for (const [i,track] of kinds.entries()) {
    const sound = i === 0, hide = sound ? 'video' : 'audio';
    let end = 0;
    out.push('<playlist id="cut' + i + '">');
    for (const clip of track.clips) {
      if (clip.start > end) out.push('<blank length="' + (clip.start - end) + '"/>');
      out.push('<entry producer="' + media.get(clip.fileId)?.id + '" in="' + clip.in + '" out="' + (clip.out - 1) + '"/>');
      end = clip.end;
    }
    out.push('</playlist><playlist id="empty' + i + '"/><tractor id="t' + i + '" in="0" out="' + (length - 1) + '">' + fields('track_name', track.name)
      + (sound ? fields('audio_track',1) : '') + '<track producer="cut' + i + '" hide="' + hide + '"/><track producer="empty' + i + '" hide="' + hide + '"/>');
    const gain = track.clips[0].gain ?? 1;
    if (sound && gain !== 1) out.push('<filter>' + prop('mlt_service','volume') + prop('internal_added',237) + prop('level',20 * Math.log10(gain)) + prop('disable',0) + '</filter>');
    out.push('</tractor>');
  }
  out.push('<tractor id="' + sequence + '" in="0" out="' + (length - 1) + '">' + fields('uuid',sequence) + fields('clipname',plan.name) + fields('id',3)
    + fields('folderid',2) + fields('producer_type',17) + fields('sequenceproperties.documentuuid',sequence) + fields('control_uuid',sequence)
    + fields('sequenceproperties.tracksCount',2) + fields('sequenceproperties.hasAudio',1) + fields('sequenceproperties.hasVideo',1)
    + fields('markers',guides) + fields('sequenceproperties.guides',guides) + fields('maxduration',length)
    + '<track producer="bg"/><track producer="t0"/><track producer="t1"/>',
    '<transition>' + prop('a_track',0) + prop('b_track',1) + prop('mlt_service','mix') + prop('always_active',1) + prop('sum',1) + prop('internal_added',237) + '</transition></tractor>',
    '<playlist id="main_bin">' + prop('xml_retain',1) + fields('folder.-1.2','Sequences') + fields('sequenceFolder',2)
    + fields('docproperties.activetimeline',sequence) + fields('docproperties.documentid',Date.now()) + fields('docproperties.version','1.1')
    + fields('docproperties.patchversion',1) + fields('docproperties.uuid',sequence) + fields('docproperties.sessionid',sequence)
    + fields('docproperties.opensequences',sequence) + fields('docproperties.guidesCategories',JSON.stringify(cats))
    // A nonempty, unregistered key makes Kdenlive resolve the embedded MLT profile. With an
    // absent or empty key the editor can silently select its PAL default.
    + fields('docproperties.profile','openfilm_embedded_' + plan.width + 'x' + plan.height + '_30p_709')
    + '<entry producer="' + sequence + '" in="0" out="0"/>',
    ...[...media.values()].map(({id}) => '<entry producer="' + id + '"/>'),
    '</playlist><tractor id="master" in="0" out="' + (length - 1) + '">' + fields('projectTractor',1)
    + '<track producer="' + sequence + '" in="0" out="' + (length - 1) + '"/></tractor></mlt>');
  return out.join('\n') + '\n';
}
