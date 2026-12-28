// Offline, source-linked FCP7 XML for Premiere's File > Import. No editor process or media writes.
import { execFile } from 'node:child_process';
import { lstat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, parse, sep } from 'node:path';
import { promisify } from 'node:util';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { localPath } from 'openfilm/project-tools';

const exec = promisify(execFile);
const maxClips = 256;
const invalidText = /[\u0000-\u001f\ufffe\uffff]/;

function pathOf(value, output = false) {
  const file = localPath(value);
  if (!value.isWellFormed() || invalidText.test(value) || value.split(/[\\/]/).includes('..') ||
      (process.platform === 'win32' && file.slice(3).split(sep).some(part =>
        /[. ]$|[<>"|?*]|^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part)))) {
    throw new Error('Use a plain local path without traversal or device names.');
  }
  if (output ? !/\.xml$/i.test(file) : !/\.(mp4|mov)$/i.test(file)) {
    throw new Error(output ? 'Choose a new .xml file.' : 'Choose a local MP4 or MOV video.');
  }
  return file;
}

// Reject links, junctions and non-file inputs before passing any source to ffprobe.
async function checkPath(path, directory = false) {
  let current = parse(path).root;
  for (const part of path.slice(current.length).split(sep).filter(Boolean)) {
    current = join(current, part);
    const stat = await lstat(current);
    if (directory || current !== path) {
      if (!stat.isDirectory()) throw new Error('Choose an existing directory without links or junctions.');
    } else if (!stat.isFile() || !stat.size) throw new Error('Expected a nonempty regular video file.');
  }
}

// Use the video stream's own frame count. AAC padding can extend the container past the last picture.
// Force the MOV demuxer so a renamed playlist cannot direct ffprobe to a different input.
async function probe(source, nle, signal) {
  await checkPath(source);
  const entries = 'stream=codec_type,width,height,nb_frames,avg_frame_rate,r_frame_rate,start_time,duration,' +
    'sample_aspect_ratio,field_order,sample_rate,channels:stream_disposition=attached_pic:' +
    'stream_side_data=rotation:stream_tags=timecode:format_tags=timecode';
  const args = ['-v', 'error', '-protocol_whitelist', 'file', '-f', 'mov', '-enable_drefs', '0',
    '-use_absolute_path', '0', '-show_entries', entries, '-of', 'json', '-i', source];
  const { stdout } = await exec('ffprobe', args, { signal, windowsHide: true, timeout: 15000 }).catch(error => {
    signal?.throwIfAborted();
    if (error.code === 'ENOENT') throw new Error('Install ffprobe or add it to PATH to export a timeline.');
    throw new Error('Cannot read MP4 or MOV source: ' + source);
  });
  const { streams = [], format } = parseFfprobeJson(stdout);
  const videos = streams.filter(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const audio = streams.filter(s => s.codec_type === 'audio');
  const [v] = videos, [a] = audio;
  if (videos.length !== 1 || !v.width || !v.height || Number(v.start_time) !== 0 ||
      ![undefined, '1:1'].includes(v.sample_aspect_ratio) || v.side_data_list?.some(s => s.rotation) ||
      ![undefined, 'progressive', 'unknown'].includes(v.field_order)) {
    throw new Error('Use one upright progressive video stream with square pixels starting at zero.');
  }
  const [num, den] = (v.avg_frame_rate ?? '').split('/').map(Number);
  const fps = num / den, frames = Number(v.nb_frames);
  if (!(fps >= 1 && fps <= 120) || nle.nleRate(fps).fps !== fps || v.avg_frame_rate !== v.r_frame_rate ||
      !Number.isSafeInteger(frames) || frames < 1 || !(Math.abs(Number(v.duration) * fps - frames) < 0.001)) {
    throw new Error('Use constant frame rate footage with a known integer or NTSC frame clock and frame count.');
  }
  if (audio.length && (audio.length !== 1 || ![1, 2].includes(a.channels) || !(Number(a.sample_rate) > 0) ||
      Number(a.start_time) !== 0 || !(Number(a.duration) > 0))) {
    throw new Error('Use a single mono or stereo audio stream starting with the video.');
  }
  const tc = v.tags?.timecode ?? format?.tags?.timecode ?? streams.find(s => s.tags?.timecode)?.tags.timecode;
  const timecode = nle.sourceTimecode(tc, fps);
  if (tc && !timecode) throw new Error('Source timecode does not match the frame rate.');
  return { frames, w: v.width, h: v.height, fps, duration: frames / fps, timecode, hasVideo: true,
    hasAudio: !!a, channels: a?.channels, sampleRate: Number(a?.sample_rate), audioDuration: Number(a?.duration) };
}

async function timeline({ file, clips, title }, { signal } = {}) {
  file = pathOf(file, true);
  if (title === undefined) title = basename(file, extname(file));
  if (typeof title !== 'string' || !title.trim() || title.length > 160 || !title.isWellFormed() || invalidText.test(title)) {
    throw new Error('Use a sequence title of 1–160 characters on one line.');
  }
  if (!Array.isArray(clips) || !clips.length || clips.length > maxClips) throw new Error('Provide 1–256 clips in playback order.');
  const ranges = clips.map(clip => {
    if (!clip || typeof clip !== 'object' || Object.keys(clip).some(k => !['source', 'in', 'out'].includes(k)) ||
        !Number.isSafeInteger(clip.in) || !Number.isSafeInteger(clip.out) || clip.in < 0 || clip.out <= clip.in) {
      throw new Error('Each clip needs source and integer frames 0 <= in < out (exclusive).');
    }
    return { ...clip, source: pathOf(clip.source) };
  });
  signal?.throwIfAborted();
  await checkPath(dirname(file), true);
  // Load the built-in library on demand. An installation missing film can still read existing XML.
  const { library } = await import('openfilm/plugin-command');
  const film = await library('film').catch(() => null);
  if (!film?.nle) throw new Error('Timeline export requires the OpenFilm film library. Update or repair OpenFilm.');
  const nle = await film.nle();
  const sources = new Map(), pictures = [], sounds = [];
  let durationFrames = 0, first;
  for (const { source, in: from, out: to } of ranges) {
    signal?.throwIfAborted();
    if (!sources.has(source)) sources.set(source, await probe(source, nle, signal));
    const facts = sources.get(source);
    first ??= facts;
    if (facts.fps !== first.fps || facts.w !== first.w || facts.h !== first.h) {
      throw new Error('Use sources with the same frame rate and dimensions.');
    }
    if (to > facts.frames) throw new Error('Clip out exceeds the ' + facts.frames + ' frames of video in ' + source + '.');
    // Encoders often end the sound just before the picture: by part of a frame, or of an AAC packet (1024 samples).
    const short = facts.hasAudio ? to / facts.fps - facts.audioDuration : 0;
    if (short > Math.max(1 / facts.fps, 1024 / facts.sampleRate) + 0.000001) {
      throw new Error('Clip out exceeds the sound in ' + source + ', which ends at ' + facts.audioDuration.toFixed(3) + ' seconds.');
    }
    const id = 'cut-' + pictures.length;
    const common = { path: source, src: basename(source), facts, at: durationFrames / facts.fps, from: from / facts.fps, speed: 1 };
    durationFrames += to - from;
    pictures.push({ ...common, kind: 'video', id, end: durationFrames / facts.fps, track: 0, hidden: false });
    if (facts.hasAudio) sounds.push({ ...common, id: 'audio-' + id, picture: id, to: to / facts.fps, volume: 1, enabled: true, role: 'footage' });
  }
  const { w, h, fps } = first;
  const plan = nle.planNleTimeline({ stage: { w, h }, duration: durationFrames / fps, pictures, sounds },
    { title: title.trim(), fps, audio: 'clips', footage: 'source', media: 'link', mediaDir: dirname(file) });
  const xml = nle.xmemlDocument(plan);
  if (Buffer.byteLength(xml) > 8 * 1024 * 1024) throw new Error('Timeline too large to read back. Export fewer clips.');
  signal?.throwIfAborted();
  await checkPath(dirname(file), true);
  // Exclusive creation protects existing files and links, including concurrent exports to the same destination.
  await writeFile(file, xml, { flag: 'wx', mode: 0o600 });
  return { connector: 'premiere-pro', file, format: 'xmeml', name: plan.name, width: w, height: h, rate: plan.rate,
    durationFrames, clips: pictures.length, audioClips: sounds.length, sources: sources.size };
}

export const exportTimeline = {
  name: 'export_timeline', title: 'Export an editable Premiere XML timeline', readOnly: false, offline: true,
  description: 'Cut and reorder local MP4 or MOV ranges into a new Final Cut Pro 7 XML, linking their original video and audio. Uses ffprobe. Never launches Premiere.',
  inputSchema: {
    type: 'object', required: ['file', 'clips'], additionalProperties: false,
    properties: {
      file: { type: 'string', description: 'New absolute local .xml path in an existing directory.' },
      title: { type: 'string', minLength: 1, maxLength: 160, description: 'Sequence title. Defaults to the output filename without its extension.' },
      clips: { type: 'array', minItems: 1, maxItems: maxClips, description: 'In playback order. All sources must share dimensions and a constant frame rate.',
        items: { type: 'object', additionalProperties: false, required: ['source', 'in', 'out'], properties: {
          source: { type: 'string', description: 'Absolute local path to a trusted .mp4 or .mov video.' },
          in: { type: 'integer', minimum: 0, description: 'First source frame to include, counting from zero.' },
          out: { type: 'integer', minimum: 1, description: 'First source frame to exclude.' },
        } } },
    },
  },
  run: timeline,
};
